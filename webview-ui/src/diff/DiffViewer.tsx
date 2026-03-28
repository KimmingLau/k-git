import React from 'react';
import { SideBySideHunk } from './diffParser';
import './styles.css';

interface DiffViewerProps {
  hunks: SideBySideHunk[];
  selectedHunks: Set<number>;
  onHunkToggle: (hunkId: number) => void;
  onRevert: (hunkId: number, hunkPatch: string, filePath: string, hash: string, isStaged: boolean) => void;
  filePath: string;
  hash: string;
  isStaged: boolean;
}

export default function DiffViewer({
  hunks,
  selectedHunks,
  onHunkToggle,
  onRevert,
  filePath,
  hash,
  isStaged,
}: DiffViewerProps) {
  function buildHunkPatch(hunk: SideBySideHunk): string {
    const oldCount = hunk.rawLines.filter(l => l.startsWith('-') || l.startsWith(' ')).length;
    const newCount = hunk.rawLines.filter(l => l.startsWith('+') || l.startsWith(' ')).length;
    return [
      `--- a/${filePath}`,
      `+++ b/${filePath}`,
      `@@ -${hunk.oldStart},${oldCount} +${hunk.newStart},${newCount} @@`,
      ...hunk.rawLines,
      '',
    ].join('\n');
  }

  if (hunks.length === 0) {
    return <div className="diff-empty">No changes</div>;
  }

  // Single-panel view for untracked (new) files — all lines are additions, no "before"
  if (hash === 'UNTRACKED') {
    return (
      <div className="diff-container-single">
        {hunks.map(hunk => (
          <React.Fragment key={hunk.id}>
            <div className="hunk-header-row-single">
              <span className="hunk-header-text">{hunk.header}</span>
            </div>
            {hunk.rows.map((row, rowIdx) => (
              <div key={`${hunk.id}-${rowIdx}`} className="diff-row-single row-add-only">
                <div className="col-linenum linenum-right">{row.rightLineNum ?? ''}</div>
                <div className="col-code code-right">
                  <span className="diff-prefix plus">+</span>
                  <span className="code-content">{row.rightContent ?? ''}</span>
                </div>
              </div>
            ))}
          </React.Fragment>
        ))}
      </div>
    );
  }

  return (
    <div className="diff-container">
      {/* Column headers */}
      <div className="diff-header-row">
        <div className="col-code col-code-left">Before</div>
        <div className="col-gutter"></div>
        <div className="col-code col-code-right">After</div>
      </div>

      {hunks.map(hunk => {
        const isSelected = selectedHunks.has(hunk.id);

        return (
          <React.Fragment key={hunk.id}>
            {/* Hunk header */}
            <div className="hunk-header-row" id={`hunk-${hunk.id}`}>
              <span className="hunk-header-text">{hunk.header}</span>
            </div>

            {hunk.rows.map((row, rowIdx) => {
              let rowClass = 'diff-row';
              if (row.leftType === 'removed' && !row.rightType) rowClass += ' row-del-only';
              else if (row.rightType === 'added' && !row.leftType) rowClass += ' row-add-only';
              else if (row.leftType === 'removed' || row.rightType === 'added') rowClass += ' row-changed';

              return (
                <div key={`${hunk.id}-${rowIdx}`} className={rowClass}>
                  {/* Left code */}
                  <div className="col-code code-left">
                    {row.leftType === 'removed' ? <span className="diff-prefix minus">−</span>
                      : row.leftType === 'context' ? <span className="diff-prefix"> </span>
                      : <span className="diff-prefix"> </span>}
                    <span className="code-content">{row.leftContent ?? ''}</span>
                  </div>

                  {/* Center gutter: both line numbers + action buttons on first-of-chunk */}
                  <div className="col-gutter">
                    <span className="gutter-ln gutter-ln-old">{row.leftLineNum ?? ''}</span>
                    {row.isFirstOfChunk && (
                      <>
                        <button
                          className="revert-btn"
                          title="Revert this chunk"
                          onClick={() => onRevert(hunk.id, buildHunkPatch(hunk), filePath, hash, isStaged)}
                        >↩</button>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => onHunkToggle(hunk.id)}
                          title="Select this chunk"
                          className="chunk-checkbox"
                        />
                      </>
                    )}
                    <span className="gutter-sep">│</span>
                    <span className="gutter-ln gutter-ln-new">{row.rightLineNum ?? ''}</span>
                  </div>

                  {/* Right code */}
                  <div className="col-code code-right">
                    {row.rightType === 'added' ? <span className="diff-prefix plus">+</span>
                      : row.rightType === 'context' ? <span className="diff-prefix"> </span>
                      : <span className="diff-prefix"> </span>}
                    <span className="code-content">{row.rightContent ?? ''}</span>
                  </div>
                </div>
              );
            })}
          </React.Fragment>
        );
      })}
    </div>
  );
}


