import React, { useRef, useCallback, useState, useEffect } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { CommitNode } from '../shared/types';
import { postMessage } from '../shared/vscodeApi';
import { useStore } from './App';
import GraphCanvas from './GraphCanvas';

const ROW_HEIGHT = 28;

interface CtxMenu { hash: string; shortHash: string; x: number; y: number; }

export default function CommitList() {
  const { commits, selectedCommit, setSelected } = useStore();
  const parentRef = useRef<HTMLDivElement>(null);
  const [ctxMenu, setCtxMenu] = useState<CtxMenu | null>(null);

  const virtualizer = useVirtualizer({
    count: commits.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 20,
  });

  const handleSelect = useCallback((commit: CommitNode) => {
    setSelected(commit);
    postMessage({ type: 'getCommitDetail', hash: commit.hash });
  }, [setSelected]);

  const handleContextMenu = useCallback((e: React.MouseEvent, commit: CommitNode) => {
    e.preventDefault();
    setCtxMenu({ hash: commit.hash, shortHash: commit.shortHash, x: e.clientX, y: e.clientY });
  }, []);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('contextmenu', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('contextmenu', close);
    };
  }, [ctxMenu]);

  const maxLane = commits.reduce((m, c) => Math.max(m, c.lane), 0);
  const graphWidth = (maxLane + 1) * 16 + 8;

  return (
    <div
      ref={parentRef}
      style={{ height: '100%', overflow: 'auto', position: 'relative' }}
    >
      {/* Header */}
      <div style={{
        position: 'sticky', top: 0, zIndex: 1,
        display: 'flex', height: 24, alignItems: 'center',
        background: 'var(--vscode-sideBar-background)',
        borderBottom: '1px solid var(--vscode-sideBar-border)',
        padding: '0 8px', fontSize: 11,
        color: 'var(--vscode-descriptionForeground)',
        userSelect: 'none',
      }}>
        <div style={{ width: graphWidth, flexShrink: 0 }} />
        <div style={{ flex: 1 }}>Subject</div>
        <div style={{ width: 100, flexShrink: 0 }}>Author</div>
        <div style={{ width: 80, textAlign: 'right', flexShrink: 0 }}>Date</div>
        <div style={{ width: 54, flexShrink: 0 }}>Hash</div>
      </div>

      <div style={{ height: virtualizer.getTotalSize() + 24, position: 'relative' }}>
        {virtualizer.getVirtualItems().map(vItem => {
          const commit = commits[vItem.index];
          const isSelected = selectedCommit?.hash === commit.hash;

          return (
            <CommitRow
              key={commit.hash}
              commit={commit}
              isSelected={isSelected}
              graphWidth={graphWidth}
              top={vItem.start + 24}
              onClick={() => handleSelect(commit)}
              onContextMenu={(e) => handleContextMenu(e, commit)}
            />
          );
        })}
      </div>

      {ctxMenu && (
        <CommitContextMenu
          hash={ctxMenu.hash}
          shortHash={ctxMenu.shortHash}
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
  );
}

interface CommitRowProps {
  commit: CommitNode;
  isSelected: boolean;
  graphWidth: number;
  top: number;
  onClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

function CommitRow({ commit, isSelected, graphWidth, top, onClick, onContextMenu }: CommitRowProps) {
  const refs = commit.refs.filter(Boolean);

  return (
    <div
      className={`commit-row${isSelected ? ' selected' : ''}`}
      style={{ position: 'absolute', top, width: '100%', height: ROW_HEIGHT }}
      onClick={onClick}
      onContextMenu={onContextMenu}
    >
      <div className="commit-graph-cell" style={{ width: graphWidth, flexShrink: 0 }}>
        <GraphCanvas commit={commit} graphWidth={graphWidth} rowHeight={ROW_HEIGHT} />
      </div>

      {refs.length > 0 && (
        <div className="commit-refs">
          {refs.map(ref => (
            <span
              key={ref}
              className={`commit-ref-badge${ref.includes('HEAD') ? ' head' : ''}`}
            >
              {ref.replace('HEAD -> ', '→ ')}
            </span>
          ))}
        </div>
      )}

      <div className="commit-subject" style={{ marginLeft: refs.length ? 4 : 0 }}>
        {commit.subject}
      </div>

      <div className="commit-author">{commit.author}</div>
      <div className="commit-date">{commit.dateRelative}</div>
      <div className="commit-hash">{commit.shortHash}</div>
    </div>
  );
}

function CommitContextMenu({ hash, shortHash, x, y, onClose }: {
  hash: string; shortHash: string; x: number; y: number; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.bottom > window.innerHeight) el.style.top = `${y - rect.height}px`;
    if (rect.right > window.innerWidth)   el.style.left = `${x - rect.width}px`;
  }, [x, y]);

  const doAction = (action: () => void) => {
    onClose();
    action();
  };

  type Item = { label: string; action: () => void } | '---';
  const items: Item[] = [
    {
      label: `复制 Commit ID (${shortHash})`,
      action: () => navigator.clipboard.writeText(hash),
    },
    '---',
    {
      label: 'Cherry-Pick 到当前分支',
      action: () => postMessage({ type: 'cherryPick', hash }),
    },
    {
      label: 'Checkout 此提交',
      action: () => postMessage({ type: 'checkout', ref: hash }),
    },
    {
      label: 'Reset 当前分支到此提交…',
      action: () => postMessage({ type: 'showResetPicker', hash }),
    },
    '---',
    {
      label: '从此提交新建分支…',
      action: () => postMessage({ type: 'showCreateBranchInput', hash }),
    },
    {
      label: '从此提交新建 Tag…',
      action: () => postMessage({ type: 'showCreateTagInput', hash }),
    },
  ];

  return (
    <div
      ref={ref}
      className="ctx-menu"
      style={{ position: 'fixed', top: y, left: x, zIndex: 9999 }}
      onClick={e => e.stopPropagation()}
    >
      <div className="ctx-menu-title">{shortHash}</div>
      {items.map((item, i) =>
        item === '---'
          ? <div key={i} className="ctx-sep" />
          : <CtxItem key={item.label} label={item.label} onClick={() => doAction(item.action)} />
      )}
    </div>
  );
}

function CtxItem({ label, onClick }: { label: string; onClick: () => void }) {
  const [hov, setHov] = useState(false);
  return (
    <div
      className={`ctx-item${hov ? ' hov' : ''}`}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      onClick={onClick}
    >
      {label}
    </div>
  );
}
