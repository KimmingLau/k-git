import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { t } from '../shared/i18n';
import { CommitNode, RefLabel, HistoryAction } from '../shared/types';
import { Chip, MenuEntry, useContextMenu } from '../shared/ui';
import { postMessage } from '../shared/vscodeApi';
import { formatFullTime, formatRelativeTime, formatShortTime } from './format';
import Graph, { graphWidth, laneColor } from './Graph';
import { useStore } from './store';

const ROW_HEIGHT = 30;

const REF_ICONS: Record<RefLabel['kind'], string> = { branch: 'git-branch', remote: 'cloud', tag: 'tag', head: 'target' };

export default function CommitList() {
  const { commits, hasMore, loading, loaded, selected, select, dateFormat } = useStore();
  /** Shift 连选的起点 */
  const [anchor, setAnchor] = useState<string>();
  const scrollRef = useRef<HTMLDivElement>(null);
  const menu = useContextMenu();
  const width = useMemo(() => graphWidth(commits), [commits]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const virtualizer = useVirtualizer({
    count: commits.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 15,
  });
  const items = virtualizer.getVirtualItems();

  // 滚到接近底部时加载下一页
  const lastVisible = items[items.length - 1]?.index ?? 0;
  useEffect(() => {
    if (hasMore && !loading && lastVisible >= commits.length - 20) postMessage({ type: 'loadMoreCommits' });
  }, [lastVisible, hasMore, loading, commits.length]);

  const selectSingle = (commit: CommitNode) => {
    setAnchor(commit.hash);
    select([commit.hash]);
    postMessage({ type: 'getCommitDetail', hash: commit.hash });
  };

  const onClick = (event: React.MouseEvent, commit: CommitNode) => {
    if (event.ctrlKey || event.metaKey) {
      setAnchor(commit.hash);
      select(selectedSet.has(commit.hash) ? selected.filter(hash => hash !== commit.hash) : [...selected, commit.hash]);
    } else if (event.shiftKey && anchor) {
      const from = commits.findIndex(candidate => candidate.hash === anchor);
      const to = commits.indexOf(commit);
      select(commits.slice(Math.min(from, to), Math.max(from, to) + 1).map(candidate => candidate.hash));
    } else {
      selectSingle(commit);
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const current = commits.findIndex(commit => commit.hash === (anchor ?? selected[0]));
    const next = commits[Math.max(0, Math.min(commits.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)))];
    if (!next) return;
    selectSingle(next);
    virtualizer.scrollToIndex(commits.indexOf(next));
  };

  const onContextMenu = (event: React.MouseEvent, commit: CommitNode) => {
    // 右键点在已选中的提交上就对整批操作，否则先改成只选这一个
    const targets = selectedSet.has(commit.hash) && selected.length > 1
      ? commits.filter(candidate => selectedSet.has(candidate.hash))
      : [commit];
    if (targets.length === 1 && !selectedSet.has(commit.hash)) selectSingle(commit);
    menu.open(event, targets.length === 1 ? singleMenu(commit) : multiMenu(targets));
  };

  /** 改写历史的操作，交给扩展去问用户、执行、提示 */
  const rewrite = (action: HistoryAction, targets: CommitNode[]) =>
    postMessage({ type: 'historyAction', action, hashes: targets.map(target => target.hash) });

  const singleMenu = (commit: CommitNode): MenuEntry[] => {
    const hash = commit.hash;
    const localBranches = commit.refs.filter(ref => ref.kind === 'branch' && !ref.current);
    return [
      {
        label: t('Copy Revision Number'), icon: 'copy', shortcut: commit.shortHash,
        onSelect: () => navigator.clipboard.writeText(hash),
      },
      { label: t('Copy Patch to Clipboard'), icon: 'file-code', onSelect: () => postMessage({ type: 'copyPatch', hash }) },
      'separator',
      ...localBranches.map((ref): MenuEntry => ({
        label: t('Checkout "{0}"', ref.name), icon: 'git-branch', onSelect: () => postMessage({ type: 'checkout', ref: ref.name }),
      })),
      { label: t('Checkout Revision'), icon: 'target', disabled: commit.isHead, onSelect: () => postMessage({ type: 'checkout', ref: hash }) },
      { label: t('Compare with Local'), icon: 'git-compare', onSelect: () => postMessage({ type: 'compareWithLocal', hash }) },
      'separator',
      { label: t('Cherry-Pick'), icon: 'git-pull-request', disabled: commit.isHead, onSelect: () => postMessage({ type: 'cherryPick', hashes: [hash] }) },
      { label: t('Revert Commit'), icon: 'reply', onSelect: () => postMessage({ type: 'revert', hash }) },
      'separator',
      // ── 改写历史 ──
      ...(commit.isHead ? [{ label: t('Undo Commit…'), icon: 'debug-step-back', onSelect: () => rewrite('undoCommit', [commit]) }] : []),
      { label: t('Edit Commit Message…'), icon: 'edit', onSelect: () => rewrite('reword', [commit]) },
      { label: t('Fixup…'), icon: 'wrench', onSelect: () => rewrite('fixup', [commit]) },
      { label: t('Squash Into…'), icon: 'fold-down', onSelect: () => rewrite('squashInto', [commit]) },
      { label: t('Drop Commit'), icon: 'trash', danger: true, onSelect: () => rewrite('drop', [commit]) },
      { label: t('Interactively Rebase from Here…'), icon: 'list-ordered', onSelect: () => rewrite('interactiveRebase', [commit]) },
      'separator',
      { label: t('New Branch…'), icon: 'git-branch-create', onSelect: () => postMessage({ type: 'showCreateBranchInput', hash }) },
      { label: t('New Tag…'), icon: 'tag', onSelect: () => postMessage({ type: 'showCreateTagInput', hash }) },
      'separator',
      {
        label: t('Reset Current Branch to Here…'), icon: 'discard', danger: true, disabled: commit.isHead,
        onSelect: () => postMessage({ type: 'showResetPicker', hash }),
      },
    ];
  };

  const multiMenu = (targets: CommitNode[]): MenuEntry[] => [
    {
      label: t('Copy Revision Numbers'), icon: 'copy',
      onSelect: () => navigator.clipboard.writeText(targets.map(commit => commit.hash).join('\n')),
    },
    {
      // 列表是从新到旧，cherry-pick 要按从旧到新的顺序应用
      label: t('Cherry-Pick {0} Commits', targets.length), icon: 'git-pull-request',
      onSelect: () => postMessage({ type: 'cherryPick', hashes: targets.map(commit => commit.hash).reverse() }),
    },
    'separator',
    { label: t('Squash Commits…'), icon: 'fold-down', onSelect: () => rewrite('squash', targets) },
    { label: t('Drop Commits'), icon: 'trash', danger: true, onSelect: () => rewrite('drop', targets) },
  ];

  return (
    <div className="commit-list" ref={scrollRef} tabIndex={0} onKeyDown={onKeyDown}>
      {loaded && commits.length === 0 && <div className="log-empty">{t('No commits match')}</div>}
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {items.map(item => {
          const commit = commits[item.index];
          return (
            <div
              key={commit.hash}
              className={`kg-row commit-row${selectedSet.has(commit.hash) ? ' is-selected' : ''}`}
              style={{ position: 'absolute', top: item.start, left: 0, right: 0 }}
              onClick={event => onClick(event, commit)}
              onContextMenu={event => onContextMenu(event, commit)}
            >
              <Graph commit={commit} width={width} height={ROW_HEIGHT} isFirst={item.index === 0} />
              {commit.refs.length > 0 && (
                <span className="commit-refs">
                  {commit.refs.map(ref => (
                    <Chip
                      key={`${ref.kind}:${ref.name}`}
                      icon={REF_ICONS[ref.kind]}
                      lane={laneColor(commit.laneColor)}
                      kind={ref.current ? 'head' : ref.kind === 'tag' ? 'tag' : undefined}
                    >
                      {ref.name}
                    </Chip>
                  ))}
                </span>
              )}
              <span className={`kg-label${commit.isHead ? ' is-strong' : ''}`} title={commit.subject}>{commit.subject}</span>
              <span className="kg-desc commit-author" title={commit.authorEmail}>{commit.author}</span>
              <span className="kg-desc commit-time" title={formatFullTime(commit.timestamp)}>
                {dateFormat === 'relative' ? formatRelativeTime(commit.timestamp) : formatShortTime(commit.timestamp)}
              </span>
            </div>
          );
        })}
      </div>
      {menu.element}
    </div>
  );
}
