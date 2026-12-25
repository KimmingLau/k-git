import React from 'react';
import { SideBySideHunk } from './diffParser';
import './styles.css';

interface DiffViewerProps {
  hunks: SideBySideHunk[];
  selectedChunks: Set<string>;
  onChunkToggle: (key: string) => void;
  onRevert: (hunkId: number, hunkPatch: string, filePath: string, hash: string, isStaged: boolean) => void;
  filePath: string;
  hash: string;
  isStaged: boolean;
}

export default function DiffViewer({
  hunks,
  selectedChunks,
  onChunkToggle,
  onRevert,
  filePath,
  hash,
  isStaged,
}: DiffViewerProps) {
  /** Find change chunk boundaries within a hunk's rawLines */
  function findChunkBoundaries(rawLines: string[]): { start: number; end: number }[] {
    const chunks: { start: number; end: number }[] = [];
    let i = 0;
    while (i < rawLines.length) {
      const ch = rawLines[i]?.[0];
      if (ch === '-' || ch === '+') {
        const start = i;
        while (i < rawLines.length && (rawLines[i][0] === '-' || rawLines[i][0] === '+')) i++;
        chunks.push({ start, end: i });
      } else {
        i++;
      }
    }
    return chunks;
  }

  /**
   * Build a patch for a single change chunk within a hunk.
   * Keeps the full hunk structure but flattens non-target chunks:
   *   - other chunks' `+` lines → context (they exist in the current file)
   *   - other chunks' `-` lines → dropped (they don't exist in the current file)
   * This ensures the patch context matches the real file content.
   */
  function buildChunkPatch(hunk: SideBySideHunk, chunkIndex: number): string {
    const boundaries = findChunkBoundaries(hunk.rawLines);
    const target = boundaries[chunkIndex];
    if (!target) return '';

    const patchLines: string[] = [];
    for (let i = 0; i < hunk.rawLines.length; i++) {
      const line = hunk.rawLines[i];
      const prefix = line?.[0];

      // Skip "\ No newline at end of file" markers
      if (prefix === '\\') continue;

      const isInTarget = i >= target.start && i < target.end;

      if (isInTarget) {
        // Target chunk: keep original -/+ lines
        patchLines.push(line);
      } else if (prefix === '-' || prefix === '+') {
        // Non-target chunk lines
        if (prefix === '+') {
          // + lines are present in the file → convert to context
          patchLines.push(' ' + line.slice(1));
        }
        // - lines are NOT in the file → drop
      } else {
        // Context line (or empty line treated as context)
        patchLines.push(line === '' ? ' ' : line);
      }
    }

    const oldCount = patchLines.filter(l => (l[0] ?? ' ') === ' ' || l[0] === '-').length;
    const newCount = patchLines.filter(l => (l[0] ?? ' ') === ' ' || l[0] === '+').length;

    return [
      `--- a/${filePath}`,
      `+++ b/${filePath}`,
      `@@ -${hunk.oldStart},${oldCount} +${hunk.newStart},${newCount} @@`,
      ...patchLines,
      '',
    ].join('\n');
  }

  if (hunks.length === 0) {
    return <div className="diff-empty">No changes</div>;
  }

  // 只有本地改动才能撤销和勾选；历史提交的 diff 是只读的
  const isLocalChange = hash === 'STAGED' || hash === 'UNSTAGED';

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
                    {isLocalChange && row.isFirstOfChunk && row.chunkIndex != null && (() => {
                      const chunkKey = `${hunk.id}:${row.chunkIndex}`;
                      return (
                        <>
                          <span
                            className="revert-icon"
                            title="Revert this change"
                            role="button"
                            onClick={() => onRevert(hunk.id, buildChunkPatch(hunk, row.chunkIndex!), filePath, hash, isStaged)}
                          >✕</span>
                          <input
                            type="checkbox"
                            checked={selectedChunks.has(chunkKey)}
                            onChange={() => onChunkToggle(chunkKey)}
                            title="Select this change"
                            className="chunk-checkbox"
                          />
                        </>
                      );
                    })()}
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


