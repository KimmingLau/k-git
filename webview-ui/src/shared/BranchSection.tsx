import React, { useMemo, useRef, useState } from 'react';
import { buildFileTree } from '../../../src/git/fileTree';
import './branchSection.css';
import { t } from './i18n';
import { BranchAction, BranchInfo, StashInfo, TagInfo } from './types';
import { Icon, IconButton, MenuEntry, useContextMenu, useRowVirtualizer } from './ui';
import { postMessage } from './vscodeApi';

type GroupId = 'favorites' | 'local' | 'remote' | 'tags' | 'stashes';

/** 分支区列表里的一行 */
type Row =
  | { type: 'group'; id: string; group: GroupId; count: number }
  | { type: 'folder'; id: string; depth: number; name: string }
  | { type: 'branch'; id: string; depth: number; label: string; branch: BranchInfo }
  | { type: 'tag'; id: string; depth: number; tag: TagInfo }
  | { type: 'stash'; id: string; depth: number; stash: StashInfo };

const GROUP_LABELS: Record<GroupId, () => string> = {
  favorites: () => t('Favorites'),
  local: () => t('Local'),
  remote: () => t('Remote'),
  tags: () => t('Tags'),
  stashes: () => t('Stashes'),
};

interface BranchSectionProps {
  branches: BranchInfo[];
  tags: TagInfo[];
  stashes: StashInfo[];
  /** 收藏的分支名 */
  favorites: string[];
  /** Git Log 正在看哪个分支或 tag 的历史，显示成选中 */
  logBranch?: string;
}

/** 分支区：分支、tag、stash 的列表和操作。平时在侧边栏，Git Log 移到独立窗口后跟着过去 */
export default function BranchSection({ branches, tags, stashes, favorites, logBranch }: BranchSectionProps) {
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);
  // tag 和 stash 默认收起，分支默认展开
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set(['tags', 'stashes']));
  const menu = useContextMenu();
  const currentName = branches.find(branch => branch.isHead)?.name;

  const rows = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    const matches = (name: string) => !keyword || name.toLowerCase().includes(keyword);
    const result: Row[] = [];
    const addGroup = (group: GroupId, count: number, build: () => Row[]) => {
      if (count === 0) return;
      result.push({ type: 'group', id: group, group, count });
      // 搜索时把所有分组都展开，方便看到结果
      if (keyword || !collapsed.has(group)) result.push(...build());
    };
    const branchTree = (group: GroupId, list: BranchInfo[]): Row[] =>
      buildFileTree(list.map(branch => ({ path: branch.name, branch })), { asTree: !keyword, collapsed, idPrefix: `${group}:`, baseDepth: 1 })
        .map((row): Row => row.type === 'folder'
          ? { type: 'folder', id: row.id, depth: row.depth, name: row.name }
          : { type: 'branch', id: row.id, depth: row.depth, label: keyword ? row.item.branch.name : row.name, branch: row.item.branch });

    const favoriteBranches = branches.filter(branch => favorites.includes(branch.name) && matches(branch.name));
    const local = branches.filter(branch => !branch.isRemote && matches(branch.name));
    const remote = branches.filter(branch => branch.isRemote && matches(branch.name));
    const matchedTags = tags.filter(tag => matches(tag.name));
    const matchedStashes = stashes.filter(stash => matches(stash.message));

    addGroup('favorites', favoriteBranches.length, () => favoriteBranches.map((branch): Row => (
      { type: 'branch', id: `favorites:${branch.name}`, depth: 1, label: branch.name, branch })));
    addGroup('local', local.length, () => branchTree('local', local));
    addGroup('remote', remote.length, () => branchTree('remote', remote));
    addGroup('tags', matchedTags.length, () => matchedTags.map((tag): Row => ({ type: 'tag', id: `tags:${tag.name}`, depth: 1, tag })));
    addGroup('stashes', matchedStashes.length, () => matchedStashes.map((stash): Row => ({ type: 'stash', id: `stashes:${stash.ref}`, depth: 1, stash })));
    return result;
  }, [branches, tags, stashes, favorites, search, collapsed]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useRowVirtualizer({ count: rows.length, scrollRef, overscan: 12 });

  const toggle = (id: string) => setCollapsed(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const act = (branch: BranchInfo, action: BranchAction) =>
    postMessage({ type: 'branchAction', action, name: branch.name, remote: branch.isRemote });

  const branchMenu = (branch: BranchInfo): MenuEntry[] => {
    const isFavorite = favorites.includes(branch.name);
    const other = !branch.isHead;
    const items: MenuEntry[] = [
      { label: t('Checkout'), icon: 'check', disabled: branch.isHead, onSelect: () => act(branch, 'checkout') },
      { label: t('New Branch from "{0}"…', branch.name), icon: 'git-branch-create', onSelect: () => act(branch, 'newBranch') },
    ];
    if (other && !branch.isRemote && currentName) {
      items.push({ label: t('Checkout and Rebase onto "{0}"', currentName), icon: 'blank', onSelect: () => act(branch, 'checkoutAndRebase') });
    }
    items.push(
      'separator',
      { label: t('Show Log'), icon: 'git-commit', onSelect: () => act(branch, 'showLog') },
      { label: t('Show Diff with Working Tree'), icon: 'diff', onSelect: () => act(branch, 'diffWithWorkingTree') },
    );
    if (other && currentName) {
      items.push(
        { label: t('Compare with "{0}"', currentName), icon: 'git-compare', onSelect: () => act(branch, 'compare') },
        'separator',
        { label: t('Rebase "{0}" onto "{1}"', currentName, branch.name), icon: 'blank', onSelect: () => act(branch, 'rebase') },
        { label: t('Merge "{0}" into "{1}"', branch.name, currentName), icon: 'git-merge', onSelect: () => act(branch, 'merge') },
      );
    }
    if (!branch.isRemote) {
      items.push(
        'separator',
        { label: t('Update'), icon: 'repo-pull', disabled: !branch.upstream, onSelect: () => act(branch, 'update') },
        { label: t('Push…'), icon: 'repo-push', onSelect: () => act(branch, 'push') },
        'separator',
        { label: t('Rename…'), icon: 'edit', onSelect: () => act(branch, 'rename') },
      );
    } else {
      items.push('separator');
    }
    items.push(
      { label: isFavorite ? t('Remove from Favorites') : t('Add to Favorites'), icon: isFavorite ? 'star-empty' : 'star-full', onSelect: () => act(branch, 'toggleFavorite') },
      { label: t('Delete…'), icon: 'trash', danger: true, disabled: branch.isHead, onSelect: () => act(branch, 'delete') },
    );
    return items;
  };

  const tagMenu = (tag: TagInfo): MenuEntry[] => {
    const send = (action: 'checkout' | 'delete' | 'push' | 'deleteRemote') => postMessage({ type: 'tagAction', action, name: tag.name });
    return [
      { label: t('Checkout'), icon: 'check', onSelect: () => send('checkout') },
      { label: t('Push to Remote'), icon: 'repo-push', onSelect: () => send('push') },
      'separator',
      { label: t('Delete…'), icon: 'trash', danger: true, onSelect: () => send('delete') },
      { label: t('Delete on Remote…'), icon: 'trash', danger: true, onSelect: () => send('deleteRemote') },
    ];
  };

  const stashMenu = (stash: StashInfo): MenuEntry[] => {
    const send = (action: 'apply' | 'pop' | 'drop' | 'view' | 'branch') => postMessage({ type: 'stashAction', action, ref: stash.ref });
    return [
      { label: t('Show Changes'), icon: 'diff', onSelect: () => send('view') },
      'separator',
      { label: t('Apply'), icon: 'check', onSelect: () => send('apply') },
      { label: t('Apply and Drop'), icon: 'check-all', onSelect: () => send('pop') },
      { label: t('New Branch from Stash…'), icon: 'git-branch-create', onSelect: () => send('branch') },
      'separator',
      { label: t('Drop…'), icon: 'trash', danger: true, onSelect: () => send('drop') },
    ];
  };

  const renderRow = (row: Row) => {
    const depthStyle = { ['--depth' as string]: row.type === 'group' ? 0 : row.depth };
    switch (row.type) {
      case 'group':
        return (
          <div className="kg-row kg-group-row" style={depthStyle} onClick={() => toggle(row.id)}>
            <Icon name={collapsed.has(row.id) && !search ? 'chevron-right' : 'chevron-down'} className="kg-twist" />
            <span className="kg-label">{GROUP_LABELS[row.group]()}</span>
            <span className="kg-desc">{row.count}</span>
          </div>
        );
      case 'folder':
        return (
          <div className="kg-row" style={depthStyle} onClick={() => toggle(row.id)}>
            <Icon name={collapsed.has(row.id) ? 'chevron-right' : 'chevron-down'} className="kg-twist" />
            <Icon name="folder" />
            <span className="kg-label">{row.name}</span>
          </div>
        );
      case 'branch': {
        const { branch } = row;
        return (
          <div
            className={`kg-row${branch.name === logBranch ? ' is-selected' : ''}`}
            style={depthStyle}
            title={`${branch.name}\n${branch.lastCommitSubject}`}
            onDoubleClick={() => act(branch, 'showLog')}
            onContextMenu={event => menu.open(event, branchMenu(branch))}
          >
            <Icon name={branch.isHead ? 'star-full' : branch.isRemote ? 'cloud' : 'git-branch'} className={branch.isHead ? 'is-current' : ''} />
            <span className={`kg-label${branch.isHead ? ' is-strong' : ''}`}>{row.label}</span>
            <span className="kg-end">
              {branch.worktreePath && (
                <span className="branch-worktree" title={t('In use by a worktree: {0}', branch.worktreePath)}><Icon name="worktree" /></span>
              )}
              {branch.ahead > 0 && <span className="kg-count-up" title={t('{0} commits to push', branch.ahead)}>↑{branch.ahead}</span>}
              {branch.behind > 0 && <span className="kg-count-down" title={t('{0} commits to pull', branch.behind)}>↓{branch.behind}</span>}
            </span>
          </div>
        );
      }
      case 'tag':
        return (
          <div className={`kg-row${row.tag.name === logBranch ? ' is-selected' : ''}`} style={depthStyle} title={row.tag.subject}
            onDoubleClick={() => postMessage({ type: 'branchAction', action: 'showLog', name: row.tag.name, remote: false })}
            onContextMenu={event => menu.open(event, tagMenu(row.tag))}>
            <Icon name="tag" />
            <span className="kg-label">{row.tag.name}</span>
            <span className="kg-desc kg-hash">{row.tag.hash}</span>
          </div>
        );
      case 'stash':
        return (
          <div className="kg-row" style={depthStyle} title={row.stash.ref}
            onClick={() => postMessage({ type: 'stashAction', action: 'view', ref: row.stash.ref })}
            onContextMenu={event => menu.open(event, stashMenu(row.stash))}>
            <Icon name="archive" />
            <span className="kg-label">{row.stash.message}</span>
          </div>
        );
    }
  };

  const repo = (action: 'fetch' | 'pull' | 'push' | 'update') => postMessage({ type: 'repoAction', action });

  return (
    <div className="branch-section">
      <div className="kg-section-title">
        {t('Branches')}
        <span className="kg-spacer" />
        <IconButton icon="search" title={t('Search Branches')} active={searching}
          onClick={() => { setSearching(!searching); setSearch(''); }} />
        <IconButton icon="repo-fetch" title={t('Fetch All Remotes')} onClick={() => repo('fetch')} />
        <IconButton icon="repo-pull" title={t('Update Project')} onClick={() => repo('update')} />
        <IconButton icon="repo-push" title={t('Push…')} onClick={() => repo('push')} />
      </div>
      {searching && (
        <div className="branch-search">
          <input
            className="kg-input"
            autoFocus
            placeholder={t('Search branches, tags and stashes')}
            value={search}
            onChange={event => setSearch(event.target.value)}
            onKeyDown={event => { if (event.key === 'Escape') { setSearching(false); setSearch(''); } }}
          />
        </div>
      )}
      <div className="branch-list" ref={scrollRef}>
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map(item => (
            <div key={rows[item.index].id} style={{ position: 'absolute', top: item.start, left: 0, right: 0 }}>
              {renderRow(rows[item.index])}
            </div>
          ))}
        </div>
      </div>
      {menu.element}
    </div>
  );
}
