import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { t } from '../shared/i18n';
import { ChangeEntry, ExtensionMessage, OperationKind } from '../shared/types';
import { Button, Checkbox, CheckState, Icon, IconButton, MenuEntry, useContextMenu } from '../shared/ui';
import RepositorySwitcher from '../shared/RepositorySwitcher';
import { getState, onMessage, postMessage, request, setState } from '../shared/vscodeApi';
import { expandTo } from '../../../src/git/fileTree';
import { buildRows, groupOf, Row } from './changeTree';
import { useStore } from './store';

const ROW_HEIGHT = 30;

interface SavedState { asTree: boolean; message: string }

export default function CommitPanel() {
  const { changes, operation, conflictLabels, mergeMessage, repositories, activeRepository, loaded } = useStore();
  const saved = useMemo(() => getState<SavedState>(), []);
  const [asTree, setAsTree] = useState(saved?.asTree ?? true);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  /** 选中的文件路径（可多选） */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /** 键盘焦点所在的行，也是 Shift 连选的起点 */
  const [focusedId, setFocusedId] = useState<string>();
  /** 刚被切换到、还要滚动到可见位置的行 */
  const [revealId, setRevealId] = useState<string>();
  const menu = useContextMenu();

  const rows = useMemo(() => buildRows(changes, asTree, collapsed), [changes, asTree, collapsed]);
  const inclusionByPath = useMemo(() => new Map(changes.map(entry => [entry.path, entry.included])), [changes]);
  const includedCount = changes.filter(entry => entry.included !== 'none').length;
  // 合并等操作进行中时不能只提交一部分，勾选框停用
  const checkDisabled = operation !== undefined;

  // 文件从列表里消失后，选中状态也清掉
  useEffect(() => {
    const existing = new Set(changes.map(entry => entry.path));
    setSelected(previous => {
      const next = new Set([...previous].filter(filePath => existing.has(filePath)));
      return next.size === previous.size ? previous : next;
    });
  }, [changes]);

  // 在 diff 里切换上一个 / 下一个文件时，扩展要知道列表是怎么排的
  useEffect(() => postMessage({ type: 'setChangeLayout', asTree }), [asTree]);

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
  });

  // 在 diff 或合并编辑器里切换了文件：选中它，所在的分组和目录折叠着就展开
  useEffect(() => onMessage((message: ExtensionMessage) => {
    if (message.type !== 'selectFile') return;
    const entry = useStore.getState().changes.find(candidate => candidate.path === message.path);
    if (!entry) return;
    const group = groupOf(entry);
    const id = `${group}:${entry.path}`;
    setCollapsed(previous => {
      const next = expandTo(previous, id);
      next.delete(group);
      return next;
    });
    setSelected(new Set([entry.path]));
    setFocusedId(id);
    setRevealId(id);
  }), []);

  // 展开后行号才确定，所以等列表更新完再滚动
  useEffect(() => {
    if (!revealId) return;
    virtualizer.scrollToIndex(rows.findIndex(row => row.id === revealId));
    setRevealId(undefined);
  }, [revealId, rows]);

  const checkStateOf = (paths: string[]): CheckState => {
    // 只提交了文件里一部分代码块的文件，自己就是半选状态
    const states = paths.map(filePath => inclusionByPath.get(filePath) ?? 'none');
    if (states.every(state => state === 'all')) return 'checked';
    return states.every(state => state === 'none') ? 'unchecked' : 'mixed';
  };
  const pathsOf = (row: Row) => (row.type === 'file' ? [row.entry.path] : row.paths);

  const toggleInclude = (paths: string[]) => {
    postMessage({ type: 'setIncluded', paths, included: checkStateOf(paths) !== 'checked' });
  };
  const toggleCollapse = (id: string) => {
    setCollapsed(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const open = (entry: ChangeEntry) => postMessage({ type: 'showChangeDiff', path: entry.path });

  const onRowClick = (event: React.MouseEvent, row: Row) => {
    setFocusedId(row.id);
    if (row.type !== 'file') {
      toggleCollapse(row.id);
      return;
    }
    const filePath = row.entry.path;
    if (event.ctrlKey || event.metaKey) {
      setSelected(previous => {
        const next = new Set(previous);
        if (next.has(filePath)) next.delete(filePath); else next.add(filePath);
        return next;
      });
    } else if (event.shiftKey && focusedId) {
      const from = rows.findIndex(candidate => candidate.id === focusedId);
      const to = rows.findIndex(candidate => candidate.id === row.id);
      const range = rows.slice(Math.min(from, to), Math.max(from, to) + 1);
      setSelected(new Set(range.flatMap(candidate => (candidate.type === 'file' ? [candidate.entry.path] : []))));
    } else {
      setSelected(new Set([filePath]));
      open(row.entry);
    }
  };

  const onRowContextMenu = (event: React.MouseEvent, row: Row) => {
    setFocusedId(row.id);
    // 右键点在已选中的文件上就对整批选中的文件操作，否则只对点到的这一行
    const paths = row.type === 'file' && selected.has(row.entry.path) ? [...selected] : pathsOf(row);
    if (row.type === 'file' && !selected.has(row.entry.path)) setSelected(new Set([row.entry.path]));
    const entries = changes.filter(entry => paths.includes(entry.path));
    menu.open(event, buildMenu(entries, row));
  };

  const buildMenu = (entries: ChangeEntry[], row: Row): MenuEntry[] => {
    const single = row.type === 'file' ? row.entry : undefined;
    const allUntracked = entries.every(entry => entry.kind === 'untracked');
    const anyTracked = entries.some(entry => entry.kind !== 'untracked');
    const paths = entries.map(entry => entry.path);
    const items: MenuEntry[] = [];
    if (single) {
      items.push({
        label: single.kind === 'conflict' ? t('Resolve Conflicts…') : t('Show Diff'),
        icon: single.kind === 'conflict' ? 'git-merge' : 'diff',
        onSelect: () => open(single),
      });
      if (single.kind !== 'deleted') {
        items.push({ label: t('Open File'), icon: 'go-to-file', onSelect: () => postMessage({ type: 'openFile', path: single.path }) });
      }
      items.push('separator');
    }
    // 选中的全是冲突文件：可以整个文件直接用某一边的版本
    if (conflictLabels && entries.every(entry => entry.kind === 'conflict')) {
      const accept = (side: 'ours' | 'theirs') => () => postMessage({ type: 'resolveConflicts', paths, side });
      items.push({ label: t('Accept Yours ({0})', conflictLabels.ours), icon: 'chevron-right', onSelect: accept('ours') });
      items.push({ label: t('Accept Theirs ({0})', conflictLabels.theirs), icon: 'chevron-left', onSelect: accept('theirs') });
      items.push('separator');
    }
    if (anyTracked) {
      items.push({ label: t('Roll Back…'), icon: 'discard', danger: true, onSelect: () => postMessage({ type: 'rollbackChanges', paths }) });
    }
    if (allUntracked) {
      items.push({ label: t('Add to .gitignore'), icon: 'eye-closed', onSelect: () => postMessage({ type: 'ignoreFiles', paths }) });
      items.push({ label: t('Delete…'), icon: 'trash', danger: true, onSelect: () => postMessage({ type: 'deleteFiles', paths }) });
    }
    return items;
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    const position = rows.findIndex(row => row.id === focusedId);
    const current = rows[position];
    const moveTo = (target: Row | undefined) => {
      if (!target) return;
      event.preventDefault();
      setFocusedId(target.id);
      if (target.type === 'file') setSelected(new Set([target.entry.path]));
      virtualizer.scrollToIndex(rows.indexOf(target));
    };
    if (event.key === 'ArrowDown') moveTo(rows[position + 1] ?? rows[0]);
    else if (event.key === 'ArrowUp') moveTo(rows[position - 1]);
    else if (!current) return;
    else if (event.key === ' ') {
      event.preventDefault();
      if (!checkDisabled && current.group !== 'conflicts') {
        toggleInclude(current.type === 'file' && selected.has(current.entry.path) ? [...selected] : pathsOf(current));
      }
    } else if (event.key === 'Enter') {
      if (current.type === 'file') open(current.entry); else toggleCollapse(current.id);
    } else if (event.key === 'ArrowLeft' && current.type !== 'file' && !collapsed.has(current.id)) {
      toggleCollapse(current.id);
    } else if (event.key === 'ArrowRight' && current.type !== 'file' && collapsed.has(current.id)) {
      toggleCollapse(current.id);
    }
  };

  const switchLayout = () => {
    setAsTree(!asTree);
    setState<SavedState>({ ...(getState<SavedState>() ?? { message: '' }), asTree: !asTree });
  };

  return (
    <div className="commit-panel">
      <div className="kg-section-title">
        {t('Commit')}
        <RepositorySwitcher repositories={repositories} active={activeRepository} />
        <span className="kg-spacer" />
        <IconButton icon="refresh" title={t('Refresh')} onClick={() => postMessage({ type: 'ready' })} />
        <IconButton
          icon={asTree ? 'list-flat' : 'list-tree'}
          title={asTree ? t('Show as List') : t('Group by Directory')}
          onClick={switchLayout}
        />
      </div>

      <div className="change-list" ref={scrollRef} tabIndex={0} onKeyDown={onKeyDown} role="tree">
        {!loaded && <div className="empty-hint">{t('Loading…')}</div>}
        {loaded && rows.length === 0 && <div className="empty-hint">{t('No local changes')}</div>}
        <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
          {virtualizer.getVirtualItems().map(item => {
            const row = rows[item.index];
            return (
              <ChangeRow
                key={row.id}
                row={row}
                top={item.start}
                collapsed={collapsed.has(row.id)}
                selected={row.type === 'file' && selected.has(row.entry.path)}
                focused={row.id === focusedId}
                checkState={checkStateOf(pathsOf(row))}
                checkDisabled={checkDisabled}
                onToggleInclude={() => toggleInclude(pathsOf(row))}
                onClick={event => onRowClick(event, row)}
                onContextMenu={event => onRowContextMenu(event, row)}
              />
            );
          })}
        </div>
      </div>

      <CommitBox includedCount={includedCount} operation={operation} mergeMessage={mergeMessage} />
      {menu.element}
    </div>
  );
}

const GROUP_LABELS = {
  conflicts: () => t('Conflicts'),
  changes: () => t('Changes'),
  untracked: () => t('Unversioned Files'),
};

function ChangeRow({ row, top, collapsed, selected, focused, checkState, checkDisabled, onToggleInclude, onClick, onContextMenu }: {
  row: Row;
  top: number;
  collapsed: boolean;
  selected: boolean;
  focused: boolean;
  checkState: CheckState;
  checkDisabled: boolean;
  onToggleInclude: () => void;
  onClick: (event: React.MouseEvent) => void;
  onContextMenu: (event: React.MouseEvent) => void;
}) {
  const classes = ['kg-row'];
  if (row.type === 'group') classes.push('kg-group-row');
  if (row.type === 'file') classes.push(`is-${row.entry.kind}`);
  if (selected) classes.push('is-selected');
  if (focused) classes.push('is-focused');
  // 冲突文件不能勾选，要先解决冲突
  const checkbox = row.group !== 'conflicts'
    && <Checkbox state={checkState} onToggle={onToggleInclude} disabled={checkDisabled} label={t('Include in commit')} />;
  const twist = row.type !== 'file' && <Icon name={collapsed ? 'chevron-right' : 'chevron-down'} className="kg-twist" />;

  return (
    <div
      className={classes.join(' ')}
      style={{ position: 'absolute', top, left: 0, right: 0, ['--depth' as string]: row.depth }}
      role="treeitem"
      aria-selected={selected}
      onClick={onClick}
      onContextMenu={onContextMenu}
    >
      {twist}
      {checkbox}
      {row.type === 'group' && (
        <>
          <span className="kg-label">{GROUP_LABELS[row.group]()}</span>
          <span className="kg-desc">{row.paths.length === 1 ? t('1 file') : t('{0} files', row.paths.length)}</span>
        </>
      )}
      {row.type === 'folder' && (
        <>
          <Icon name="folder" />
          <span className="kg-label">{row.name}</span>
        </>
      )}
      {row.type === 'file' && (
        <>
          <Icon name={row.entry.kind === 'conflict' ? 'warning' : 'file'} />
          <span className="kg-label" title={row.entry.oldPath ? `${row.entry.oldPath} → ${row.entry.path}` : row.entry.path}>{row.name}</span>
          {row.entry.oldPath && <span className="kg-desc">{t('renamed from {0}', row.entry.oldPath)}</span>}
          {!row.entry.oldPath && row.depth === 1 && row.directory && <span className="kg-desc">{row.directory}</span>}
        </>
      )}
    </div>
  );
}

// ─── 提交说明和提交按钮 ───────────────────────────────────────────────────────

const OPERATION_TEXT: Record<OperationKind, () => string> = {
  merge: () => t('Merge in progress. Resolve conflicts, then commit.'),
  rebase: () => t('Rebase in progress. Resolve conflicts, then continue.'),
  'cherry-pick': () => t('Cherry-pick in progress. Resolve conflicts, then continue.'),
  revert: () => t('Revert in progress. Resolve conflicts, then continue.'),
};

function CommitBox({ includedCount, operation, mergeMessage }: { includedCount: number; operation?: OperationKind; mergeMessage?: string }) {
  const [message, setMessage] = useState(() => getState<SavedState>()?.message ?? '');
  const [amend, setAmend] = useState(false);
  const [signoff, setSignoff] = useState(false);
  const [busy, setBusy] = useState(false);
  /** 勾选 amend 前输入框里的内容，取消勾选时还原 */
  const messageBeforeAmend = useRef('');
  const amendRef = useRef(false);
  amendRef.current = amend;
  const menu = useContextMenu();

  // 输入的提交说明随时存下来，面板被隐藏再打开也不会丢
  const updateMessage = (next: string) => {
    setMessage(next);
    setState<SavedState>({ ...(getState<SavedState>() ?? { asTree: true }), message: next });
  };

  useEffect(() => onMessage((reply: ExtensionMessage) => {
    if (reply.type === 'loadLastCommitMessage' && amendRef.current) updateMessage(reply.message);
    // 扩展要求换掉说明框的内容（撤销提交后放回它的说明，或准备 fixup! 说明）
    if (reply.type === 'setCommitMessage') updateMessage(reply.message);
  }), []);

  // 合并进行中：说明框是空的就预填 git 准备好的合并说明，用户已经写了内容则不动
  useEffect(() => {
    if (mergeMessage && message.trim() === '') updateMessage(mergeMessage);
  }, [mergeMessage]);

  const toggleAmend = () => {
    if (amend) {
      updateMessage(messageBeforeAmend.current);
    } else {
      messageBeforeAmend.current = message;
      postMessage({ type: 'getLastCommitMessage' });
    }
    setAmend(!amend);
  };

  // 合并提交包含全部结果，不需要勾选；amend 可以只改提交说明
  const canCommit = message.trim() !== '' && !busy && (includedCount > 0 || amend || operation === 'merge');

  const submit = (push: boolean) => {
    if (!canCommit) return;
    setBusy(true);
    request({ type: 'commitChanges', message: message.trim(), amend, signoff, push })
      .then(() => {
        // 成功后才清空说明；失败时保留，避免重写
        updateMessage('');
        setAmend(false);
      })
      .catch(() => { /* 错误已由扩展侧提示 */ })
      .finally(() => setBusy(false));
  };

  const showHistory = (event: React.MouseEvent) => {
    const anchor = event.currentTarget;
    const unsubscribe = onMessage(reply => {
      if (reply.type !== 'loadMessageHistory') return;
      unsubscribe();
      menu.openAt(anchor, reply.messages.length === 0
        ? [{ label: t('No previous commit messages'), disabled: true, onSelect: () => undefined }]
        : reply.messages.map(text => ({ label: text.split('\n')[0], onSelect: () => updateMessage(text) })), 'above');
    });
    postMessage({ type: 'getMessageHistory' });
  };

  const showOptions = (event: React.MouseEvent) => {
    menu.openAt(event.currentTarget, [
      { label: t('Sign-off Commit'), icon: signoff ? 'check' : 'blank', onSelect: () => setSignoff(!signoff) },
      'separator',
      { label: t('Stash Changes…'), icon: 'archive', onSelect: () => postMessage({ type: 'repoAction', action: 'stash' }) },
    ], 'above');
  };

  // 变基、cherry-pick、revert 停下来时，下一步是"继续"而不是提交
  const continuing = operation !== undefined && operation !== 'merge';
  const commitLabel = operation === 'merge' ? t('Commit Merge') : amend ? t('Amend Commit') : t('Commit');

  return (
    <div className="commit-box">
      {operation && (
        <div className="operation-banner">
          <Icon name="warning" />
          <span>{OPERATION_TEXT[operation]()}</span>
        </div>
      )}
      {!continuing && (
        <>
          <textarea
            className="kg-input"
            rows={3}
            placeholder={t('Commit message')}
            value={message}
            onChange={event => updateMessage(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) submit(false);
            }}
          />
          <div className="commit-line">
            <label className="kg-toggle" onClick={toggleAmend}>
              <Checkbox state={amend ? 'checked' : 'unchecked'} onToggle={toggleAmend} label={t('Amend')} />
              {t('Amend')}
            </label>
            <span className="kg-spacer" />
            <IconButton icon="history" title={t('Commit Message History')} onClick={showHistory} />
            <IconButton icon="settings-gear" title={t('Commit Options')} active={signoff} onClick={showOptions} />
          </div>
        </>
      )}
      <div className="commit-line">
        {continuing ? (
          <>
            <Button primary onClick={() => postMessage({ type: 'operationAction', action: 'continue' })}>{t('Continue')}</Button>
            <Button onClick={() => postMessage({ type: 'operationAction', action: 'skip' })}>{t('Skip Commit')}</Button>
          </>
        ) : (
          <>
            <Button primary disabled={!canCommit} onClick={() => submit(false)} title={t('Commit (Ctrl+Enter)')}>{commitLabel}</Button>
            {!operation && <Button disabled={!canCommit} onClick={() => submit(true)}>{t('Commit and Push…')}</Button>}
          </>
        )}
        {operation && (
          <>
            <span className="kg-spacer" />
            <Button onClick={() => postMessage({ type: 'operationAction', action: 'abort' })}>{t('Abort')}</Button>
          </>
        )}
      </div>
      {menu.element}
    </div>
  );
}
