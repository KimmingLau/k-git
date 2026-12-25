import React, { useEffect, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { postMessage } from '../shared/vscodeApi';
import { useStore } from './store';
import { CommitNode } from '../shared/types';
import GraphCanvas from './GraphCanvas';

const ROW_H = 28;
const LANE_WIDTH = 16;

export default function LogPane() {
  return (
    <div className="log-pane">
      {/* 左：提交列表 */}
      <div className="log-commit-col">
        <CommitListHeader />
        <CommitVirtualList />
      </div>

      {/* 右：提交详情 */}
      <div className="log-detail-col">
        <CommitDetailView />
      </div>
    </div>
  );
}

// ─── 提交列表 ─────────────────────────────────────────────────────────────────

function CommitListHeader() {
  const { author, search, activeBranch, setFilter, setActiveBranch, setLoading } = useStore();

  const apply = () => {
    setLoading(true);
    postMessage({ type: 'getCommits', branch: activeBranch || undefined, author: author || undefined, search: search || undefined });
  };

  const clearBranch = () => {
    setActiveBranch('');
    setLoading(true);
    postMessage({ type: 'getCommits', author: author || undefined, search: search || undefined });
  };

  return (
    <div className="log-list-header">
      <input placeholder="Text or hash" value={search} onChange={e => setFilter({ search: e.target.value })} onKeyDown={e => e.key === 'Enter' && apply()} />
      <input placeholder="User" value={author} onChange={e => setFilter({ author: e.target.value })} onKeyDown={e => e.key === 'Enter' && apply()} />
      {activeBranch && <span className="branch-chip" onClick={clearBranch} title="点击清除分支过滤">⎇ {activeBranch} ×</span>}
    </div>
  );
}

interface CtxMenu { hash: string; shortHash: string; x: number; y: number; }

function CommitVirtualList() {
  const { commits, selectedCommit, setSelectedCommit } = useStore();
  const parentRef = useRef<HTMLDivElement>(null);
  const [ctxMenu, setCtxMenu] = useState<CtxMenu | null>(null);

  const virtualizer = useVirtualizer({
    count: commits.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_H,
    overscan: 15,
  });

  const select = (c: CommitNode) => {
    setSelectedCommit(c);
    postMessage({ type: 'getCommitDetail', hash: c.hash });
  };

  // 图的宽度要容纳所有用到的列：提交自己的列、穿过的线、合并线的两端
  const maxLane = commits.reduce((m, c) => Math.max(
    m, c.lane,
    ...c.passThrough.map(p => p.lane),
    ...c.mergeLines.map(l => Math.max(l.fromLane, l.toLane)),
  ), 0);
  const graphW = (maxLane + 1) * LANE_WIDTH + 6;

  return (
    <div ref={parentRef} style={{ flex: 1, overflow: 'auto' }}>
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map(vi => {
          const c = commits[vi.index];
          const sel = selectedCommit?.hash === c.hash;
          return (
            <div
              key={c.hash}
              className={`log-commit-row${sel ? ' selected' : ''}`}
              style={{ position: 'absolute', top: vi.start, height: ROW_H, width: '100%' }}
              onClick={() => select(c)}
              onContextMenu={e => {
                e.preventDefault();
                select(c);
                setCtxMenu({ hash: c.hash, shortHash: c.shortHash, x: e.clientX, y: e.clientY });
              }}
            >
              <div style={{ width: graphW, flexShrink: 0 }}>
                <GraphCanvas commit={c} graphWidth={graphW} rowHeight={ROW_H} />
              </div>
              {/* Refs */}
              {c.refs.filter(Boolean).map(ref => (
                <span key={ref} className={`ref-badge${ref.includes('HEAD') ? ' head' : ''}`}>
                  {ref.replace('HEAD -> ', '→')}
                </span>
              ))}
              {/* Subject */}
              <span className="log-subject">{c.subject}</span>
              {/* Meta */}
              <span className="log-author">{c.author}</span>
              <span className="log-date">{c.dateRelative}</span>
            </div>
          );
        })}
      </div>
      {ctxMenu && <CommitContextMenu {...ctxMenu} onClose={() => setCtxMenu(null)} />}
    </div>
  );
}

// ─── 提交右键菜单 ─────────────────────────────────────────────────────────────

function CommitContextMenu({ hash, shortHash, x, y, onClose }: CtxMenu & { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useState<string | null>(null);

  // 点击别处或按任意键时关闭
  useEffect(() => {
    window.addEventListener('mousedown', onClose);
    window.addEventListener('keydown', onClose);
    return () => {
      window.removeEventListener('mousedown', onClose);
      window.removeEventListener('keydown', onClose);
    };
  }, [onClose]);

  // 菜单超出窗口时往回挪
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.bottom > window.innerHeight) el.style.top = `${Math.max(0, y - rect.height)}px`;
    if (rect.right > window.innerWidth) el.style.left = `${Math.max(0, x - rect.width)}px`;
  }, [x, y]);

  type Item = { label: string; action: () => void } | '---';
  const items: Item[] = [
    { label: `复制 Commit ID (${shortHash})`, action: () => navigator.clipboard.writeText(hash) },
    '---',
    { label: 'Cherry-Pick 到当前分支', action: () => postMessage({ type: 'cherryPick', hash }) },
    { label: 'Checkout 此提交', action: () => postMessage({ type: 'checkout', ref: hash }) },
    { label: 'Revert 此提交', action: () => postMessage({ type: 'revert', hash }) },
    { label: 'Reset 当前分支到此提交…', action: () => postMessage({ type: 'showResetPicker', hash }) },
    '---',
    { label: '从此提交新建分支…', action: () => postMessage({ type: 'showCreateBranchInput', hash }) },
    { label: '从此提交新建 Tag…', action: () => postMessage({ type: 'showCreateTagInput', hash }) },
  ];

  return (
    <div
      ref={ref}
      className="ctx-menu"
      style={{ position: 'fixed', top: y, left: x, zIndex: 9999 }}
      onMouseDown={e => e.stopPropagation()}
    >
      <div className="ctx-menu-title">{shortHash}</div>
      {items.map((item, i) =>
        item === '---'
          ? <div key={i} className="ctx-sep" />
          : (
            <div
              key={item.label}
              className={`ctx-item${hovered === item.label ? ' hov' : ''}`}
              onMouseEnter={() => setHovered(item.label)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => { onClose(); item.action(); }}
            >
              {item.label}
            </div>
          )
      )}
    </div>
  );
}

// ─── 提交详情 ─────────────────────────────────────────────────────────────────

function CommitDetailView() {
  const { selectedCommit, commitDetail } = useStore();

  if (!selectedCommit) {
    return <div className="log-detail-placeholder">Select commit to view changes</div>;
  }
  if (!commitDetail) {
    return <div className="log-detail-placeholder">Loading…</div>;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <div className="detail-header">
        <div style={{ fontFamily: 'monospace', fontSize: 10, color: 'var(--vscode-descriptionForeground)' }}>{commitDetail.hash.slice(0, 12)}</div>
        <div style={{ fontWeight: 600, marginBottom: 4 }}>{commitDetail.subject}</div>
        {commitDetail.body && <div style={{ whiteSpace: 'pre-wrap', fontSize: 12, marginBottom: 4 }}>{commitDetail.body}</div>}
        <div style={{ fontSize: 11, color: 'var(--vscode-descriptionForeground)' }}>
          {commitDetail.author} · {commitDetail.date.slice(0, 10)}
          &nbsp;·&nbsp; +{commitDetail.stats.insertions} -{commitDetail.stats.deletions}
        </div>
      </div>
      <div style={{ overflowY: 'auto', flex: 1 }}>
        {commitDetail.files.map(f => (
          <div
            key={f.path}
            className="detail-file-row"
            onClick={() => postMessage({ type: 'getFileDiff', hash: commitDetail.hash, path: f.path })}
          >
            <span className={`status-char status-${f.status[0].toUpperCase()}`}>{f.status[0].toUpperCase()}</span>
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12 }}>{f.path}</span>
            <span style={{ fontSize: 10, color: '#73c991' }}>+{f.insertions}</span>
            <span style={{ fontSize: 10, color: '#f14c4c', marginLeft: 3 }}>-{f.deletions}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
