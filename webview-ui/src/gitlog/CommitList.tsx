import React, { useRef, useCallback } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { CommitNode } from '../shared/types';
import { postMessage } from '../shared/vscodeApi';
import { useStore } from './App';
import GraphCanvas from './GraphCanvas';

const ROW_HEIGHT = 28;

export default function CommitList() {
  const { commits, selectedCommit, setSelected } = useStore();
  const parentRef = useRef<HTMLDivElement>(null);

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
            />
          );
        })}
      </div>
    </div>
  );
}

interface CommitRowProps {
  commit: CommitNode;
  isSelected: boolean;
  graphWidth: number;
  top: number;
  onClick: () => void;
}

function CommitRow({ commit, isSelected, graphWidth, top, onClick }: CommitRowProps) {
  const refs = commit.refs.filter(Boolean);

  return (
    <div
      className={`commit-row${isSelected ? ' selected' : ''}`}
      style={{ position: 'absolute', top, width: '100%', height: ROW_HEIGHT }}
      onClick={onClick}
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
