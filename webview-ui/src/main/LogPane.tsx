import React, { useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { postMessage } from '../shared/vscodeApi';
import { useStore } from './store';
import { CommitNode, ChangedFile } from '../shared/types';

const ROW_H = 28;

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

function CommitVirtualList() {
  const { commits, selectedCommit, setSelectedCommit, setCommitDetail } = useStore();
  const parentRef = useRef<HTMLDivElement>(null);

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

  const maxLane = commits.reduce((m, c) => Math.max(m, c.lane), 0);
  const graphW = (maxLane + 1) * 14 + 6;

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
            >
              {/* Graph dot */}
              <svg width={graphW} height={ROW_H} style={{ flexShrink: 0 }}>
                <line x1={c.lane * 14 + 7} y1={0} x2={c.lane * 14 + 7} y2={ROW_H} stroke={c.laneColor} strokeWidth={1.5} opacity={0.7} />
                <circle cx={c.lane * 14 + 7} cy={ROW_H / 2} r={4} fill={c.laneColor} stroke="var(--vscode-editor-background)" strokeWidth={1.5} />
              </svg>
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
    </div>
  );
}

// ─── 提交详情 ─────────────────────────────────────────────────────────────────

function CommitDetailView() {
  const { selectedCommit, commitDetail, fileDiffs, setFileDiff } = useStore();

  if (!selectedCommit) {
    return <div className="log-detail-placeholder">Select commit to view changes</div>;
  }
  if (!commitDetail) {
    return <div className="log-detail-placeholder">Loading…</div>;
  }

  const clickFile = (f: ChangedFile) => {
    if (!fileDiffs[f.path]) {
      postMessage({ type: 'getFileDiff', hash: commitDetail.hash, path: f.path });
    }
    // toggle: handled by store
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <div className="detail-header">
        <div style={{ fontFamily: 'monospace', fontSize: 10, color: 'var(--vscode-descriptionForeground)' }}>{commitDetail.hash.slice(0, 12)}</div>
        <div style={{ fontWeight: 600, marginBottom: 4 }}>{commitDetail.subject}</div>
        <div style={{ fontSize: 11, color: 'var(--vscode-descriptionForeground)' }}>
          {commitDetail.author} · {commitDetail.date.slice(0, 10)}
          &nbsp;·&nbsp; +{commitDetail.stats.insertions} -{commitDetail.stats.deletions}
        </div>
      </div>
      <div style={{ overflowY: 'auto', flex: 1 }}>
        {commitDetail.files.map(f => (
          <div key={f.path}>
            <div className="detail-file-row" onClick={() => clickFile(f)}>
              <span className={`status-char status-${f.status[0].toUpperCase()}`}>{f.status[0].toUpperCase()}</span>
              <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 12 }}>{f.path}</span>
              <span style={{ fontSize: 10, color: '#73c991' }}>+{f.insertions}</span>
              <span style={{ fontSize: 10, color: '#f14c4c', marginLeft: 3 }}>-{f.deletions}</span>
            </div>
            {fileDiffs[f.path] && <InlineDiff diff={fileDiffs[f.path]} />}
          </div>
        ))}
      </div>
    </div>
  );
}

function InlineDiff({ diff }: { diff: string }) {
  return (
    <div style={{ fontFamily: 'monospace', fontSize: 11, margin: '0 4px 4px', border: '1px solid var(--vscode-sideBar-border)', overflow: 'auto', maxHeight: 300 }}>
      {diff.split('\n').map((line, i) => {
        let bg = 'transparent', color = 'var(--vscode-foreground)';
        if (line.startsWith('+') && !line.startsWith('+++')) { bg = 'rgba(115,201,145,0.15)'; color = '#73c991'; }
        else if (line.startsWith('-') && !line.startsWith('---')) { bg = 'rgba(241,76,76,0.15)'; color = '#f14c4c'; }
        else if (line.startsWith('@@')) { bg = 'rgba(61,133,230,0.1)'; color = '#3b9fe8'; }
        return <div key={i} style={{ background: bg, color, padding: '0 6px', whiteSpace: 'pre', lineHeight: 1.5 }}>{line || ' '}</div>;
      })}
    </div>
  );
}
