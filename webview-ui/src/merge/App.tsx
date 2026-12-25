import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { MergeConflict, ExtensionMessage } from '../shared/types';
import { postMessage, onMessage } from '../shared/vscodeApi';

// ─── Data types ───────────────────────────────────────────────────────────────

interface CommonChunk { type: 'common'; lines: string[]; }
interface ConflictChunk {
  type: 'conflict';
  oursLabel: string;
  theirsLabel: string;
  oursLines: string[];
  theirsLines: string[];
}
type Chunk = CommonChunk | ConflictChunk;

/** 左右独立决策: null=待定, true=应用, false=拒绝 */
interface SideResolution {
  left: boolean | null;
  right: boolean | null;
}

function isResolved(r: SideResolution): boolean {
  return r.left !== null && r.right !== null;
}

function getResultLines(chunk: ConflictChunk, r: SideResolution): string[] {
  const parts: string[] = [];
  if (r.left === true) parts.push(...chunk.oursLines);
  if (r.right === true) parts.push(...chunk.theirsLines);
  return parts;
}

// ─── Parser ───────────────────────────────────────────────────────────────────

function parseConflicts(raw: string): { chunks: Chunk[]; oursLabel: string; theirsLabel: string } {
  const lines = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const chunks: Chunk[] = [];
  let buf: string[] = [];
  let oursLines: string[] = [];
  let theirsLines: string[] = [];
  let state: 'common' | 'ours' | 'base_section' | 'theirs' = 'common';
  let oursLabel = 'HEAD';
  let theirsLabel = 'incoming';
  let curOursLabel = 'HEAD';
  let firstConflict = true;

  for (const line of lines) {
    if (line.startsWith('<<<<<<<')) {
      chunks.push({ type: 'common', lines: [...buf] });
      buf = []; oursLines = [];
      curOursLabel = line.slice(8).trim() || 'HEAD';
      if (firstConflict) oursLabel = curOursLabel;
      state = 'ours';
    } else if (line.startsWith('|||||||')) {
      state = 'base_section';
    } else if (line.trimEnd() === '=======') {
      state = 'theirs'; theirsLines = [];
    } else if (line.startsWith('>>>>>>>')) {
      const tl = line.slice(8).trim() || 'incoming';
      if (firstConflict) { theirsLabel = tl; firstConflict = false; }
      chunks.push({ type: 'conflict', oursLabel: curOursLabel, theirsLabel: tl, oursLines: [...oursLines], theirsLines: [...theirsLines] });
      state = 'common';
    } else if (state === 'common') { buf.push(line); }
    else if (state === 'ours') { oursLines.push(line); }
    else if (state === 'theirs') { theirsLines.push(line); }
  }
  if (buf.length > 0) chunks.push({ type: 'common', lines: buf });
  return { chunks, oursLabel, theirsLabel };
}

function buildResult(chunks: Chunk[], resolutions: SideResolution[], editedResults: (string | null)[]): string {
  let ci = 0;
  // 按行收集再拼接，这样文件里原有的空行不会丢
  const lines: string[] = [];
  for (const chunk of chunks) {
    if (chunk.type === 'common') { lines.push(...chunk.lines); }
    else {
      const edited = editedResults[ci];
      if (edited === null) { lines.push(...getResultLines(chunk, resolutions[ci])); }
      else if (edited !== '') { lines.push(...edited.split('\n')); }
      ci++;
    }
  }
  return lines.join('\n');
}

// ─── Visual constants ─────────────────────────────────────────────────────────

const LINE_H = 20;
const GUTTER_W = 44;
const ACTION_COL_W = 28;
const CONFLICT_BG = 'rgba(255,80,80,0.13)';
const CONFLICT_BORDER = 'rgba(255,80,80,0.55)';
const RESOLVED_BG = 'rgba(70,180,70,0.12)';
const RESOLVED_BORDER = 'rgba(70,180,70,0.55)';
const PAD_BG = 'rgba(128,128,128,0.06)';
const GUTTER_BG = 'var(--vscode-sideBarSectionHeader-background)';
const PENDING_BORDER = 'rgba(255,180,0,0.45)';

// ─── Primitives ───────────────────────────────────────────────────────────────

function LineNum({ n }: { n?: number }) {
  return (
    <span style={{
      display: 'inline-flex', width: GUTTER_W, justifyContent: 'flex-end', paddingRight: 8,
      color: 'var(--vscode-editorLineNumber-foreground)', flexShrink: 0,
      userSelect: 'none', fontVariantNumeric: 'tabular-nums',
    }}>{n ?? ''}</span>
  );
}

function CodeLine({ n, content, bg, leftBorder }: {
  n?: number; content: string; bg?: string; leftBorder?: string;
}) {
  return (
    <div style={{
      display: 'flex', height: LINE_H, alignItems: 'center',
      background: bg, borderLeft: `3px solid ${leftBorder ?? 'transparent'}`,
    }}>
      <LineNum n={n} />
      <span style={{
        whiteSpace: 'pre',
        paddingRight: 4,
        fontFamily: 'var(--vscode-editor-font-family, monospace)', fontSize: 12,
      }}>{content}</span>
    </div>
  );
}

function PadLine() {
  return <div style={{ height: LINE_H, background: PAD_BG, borderLeft: '3px solid transparent' }} />;
}

/** 无背景/边框的纯图标按钮 */
function IconBtn({ label, title, onClick, muted }: {
  label: string; title: string; onClick: () => void; muted?: boolean;
}) {
  return (
    <span
      role="button" tabIndex={0}
      onClick={onClick} title={title}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onClick(); }}
      style={{
        width: 20, height: 18, fontSize: 13, lineHeight: 1,
        cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        color: 'var(--vscode-foreground)',
        opacity: muted ? 0.45 : 0.85,
        borderRadius: 2, userSelect: 'none',
      }}
    >{label}</span>
  );
}

// ─── Per-chunk renderers (called inside each column) ─────────────────────────

/** 每个 chunk 在某一列中渲染的行高（用于对齐） */
function chunkDisplayHeight(chunk: Chunk, _res?: SideResolution): number {
  if (chunk.type === 'common') return chunk.lines.length;
  return Math.max(chunk.oursLines.length, chunk.theirsLines.length, 1);
}

// ─── Main App ─────────────────────────────────────────────────────────────────

const INITIAL_SIDE: SideResolution = { left: null, right: null };

export default function App() {
  const [conflict, setConflict] = useState<MergeConflict | null>(null);
  const [chunks, setChunks] = useState<Chunk[]>([]);
  const [oursLabel, setOursLabel] = useState('HEAD');
  const [theirsLabel, setTheirsLabel] = useState('incoming');
  const [resolutions, setResolutions] = useState<SideResolution[]>([]);
  const [editedResults, setEditedResults] = useState<(string | null)[]>([]);
  const [toast, setToast] = useState('');
  const [currentConflictIdx, setCurrentConflictIdx] = useState(0);
  const conflictRefs = useRef<(HTMLDivElement | null)[]>([]);

  // Scroll sync refs
  const leftContentRef = useRef<HTMLDivElement>(null);
  const centerContentRef = useRef<HTMLDivElement>(null);
  const rightContentRef = useRef<HTMLDivElement>(null);
  const leftGutterRef = useRef<HTMLDivElement>(null);
  const rightGutterRef = useRef<HTMLDivElement>(null);
  const isScrollSyncing = useRef(false);

  useEffect(() => {
    const unsubscribe = onMessage((msg: ExtensionMessage) => {
      if (msg.type === 'loadMergeConflict') {
        setConflict(msg.conflict);
        const { chunks: parsed, oursLabel: ol, theirsLabel: tl } = parseConflicts(msg.conflict.raw);
        setChunks(parsed);
        setOursLabel(ol);
        setTheirsLabel(tl);
        const cc = parsed.filter(c => c.type === 'conflict').length;
        setResolutions(Array.from({ length: cc }, () => ({ ...INITIAL_SIDE })));
        setEditedResults(new Array(cc).fill(null));
        setCurrentConflictIdx(0);
        conflictRefs.current = new Array(cc).fill(null);
      } else if (msg.type === 'operationResult') {
        setToast(msg.message);
        setTimeout(() => setToast(''), 3000);
      }
    });
    postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  const conflictIndexMap = useMemo(() => {
    let ci = 0;
    return chunks.map(c => c.type === 'conflict' ? ci++ : -1);
  }, [chunks]);

  const lineStarts = useMemo(() => {
    let left = 1, right = 1;
    return chunks.map(chunk => {
      const s = { left, right };
      if (chunk.type === 'common') { left += chunk.lines.length; right += chunk.lines.length; }
      else { left += chunk.oursLines.length; right += chunk.theirsLines.length; }
      return s;
    });
  }, [chunks]);

  const centerStarts = useMemo(() => {
    let ci = 0, center = 1;
    return chunks.map(chunk => {
      const s = center;
      if (chunk.type === 'common') { center += chunk.lines.length; }
      else { center += getResultLines(chunk as ConflictChunk, resolutions[ci++]).length; }
      return s;
    });
  }, [chunks, resolutions]);

  const unresolvedCount = resolutions.filter(r => !isResolved(r)).length;
  const conflictCount = resolutions.length;

  const syncScroll = useCallback((source: HTMLDivElement) => {
    if (isScrollSyncing.current) return;
    isScrollSyncing.current = true;
    const { scrollTop, scrollLeft } = source;
    const allRefs = [leftContentRef, centerContentRef, rightContentRef, leftGutterRef, rightGutterRef];
    const codeRefs = [leftContentRef, centerContentRef, rightContentRef];
    for (const ref of allRefs) {
      if (ref.current && ref.current !== source) ref.current.scrollTop = scrollTop;
    }
    for (const ref of codeRefs) {
      if (ref.current && ref.current !== source) ref.current.scrollLeft = scrollLeft;
    }
    requestAnimationFrame(() => { isScrollSyncing.current = false; });
  }, []);

  const handleAction = useCallback((idx: number, side: 'left' | 'right', applied: boolean | null) => {
    setResolutions(prev => {
      const next = [...prev];
      next[idx] = { ...next[idx], [side]: applied };
      return next;
    });
    if (applied === null) {
      setEditedResults(prev => {
        const next = [...prev];
        next[idx] = null;
        return next;
      });
    }
  }, []);

  const navigateConflict = useCallback((delta: number) => {
    setCurrentConflictIdx(prev => {
      const target = prev + delta;
      if (target < 0) {
        postMessage({ type: 'openAdjacentFileMerge', direction: 'prev' });
        return prev;
      }
      if (target >= conflictCount) {
        postMessage({ type: 'openAdjacentFileMerge', direction: 'next' });
        return prev;
      }
      conflictRefs.current[target]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return target;
    });
  }, [conflictCount]);

  const acceptAll = (side: 'left' | 'right') =>
    setResolutions(prev => prev.map(r => ({
      ...r,
      [side]: true,
      ...(r[side === 'left' ? 'right' : 'left'] === null
        ? { [side === 'left' ? 'right' : 'left']: false } : {}),
    })));

  const handleApply = () => {
    if (!conflict || unresolvedCount > 0) return;
    const content = buildResult(chunks, resolutions, editedResults);
    postMessage({ type: 'applyAndContinue', path: conflict.path, content });
  };

  // ── Empty state ─────────────────────────────────────────────────────────────
  if (!conflict) {
    return (
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        height: '100vh', color: 'var(--vscode-descriptionForeground)',
        fontFamily: 'var(--vscode-font-family)', fontSize: 13,
        flexDirection: 'column', gap: 12,
      }}>
        <div style={{ fontSize: 24 }}>✓</div>
        <div>No merge conflicts detected</div>
      </div>
    );
  }

  // ── Render helpers for each column ──────────────────────────────────────────

  /** 渲染左面板 (ours) 中某个 chunk 的内容 */
  function renderLeftChunk(chunk: Chunk, chunkIdx: number) {
    const h = chunkDisplayHeight(chunk);
    if (chunk.type === 'common') {
      return chunk.lines.map((l, i) => <CodeLine key={i} n={lineStarts[chunkIdx].left + i} content={l} />);
    }
    const ci = conflictIndexMap[chunkIdx];
    const r = resolutions[ci];
    const bg = r.left === true ? RESOLVED_BG : r.left === false ? PAD_BG : CONFLICT_BG;
    const bd = r.left === true ? RESOLVED_BORDER : r.left === false ? 'transparent' : CONFLICT_BORDER;
    return (
      <>
        {chunk.oursLines.map((l, i) => (
          <CodeLine key={i} n={lineStarts[chunkIdx].left + i} content={l} bg={bg} leftBorder={bd} />
        ))}
        {Array.from({ length: h - chunk.oursLines.length }, (_, i) => <PadLine key={`p${i}`} />)}
      </>
    );
  }

  /** 渲染右面板 (theirs) 中某个 chunk 的内容 */
  function renderRightChunk(chunk: Chunk, chunkIdx: number) {
    const h = chunkDisplayHeight(chunk);
    if (chunk.type === 'common') {
      return chunk.lines.map((l, i) => <CodeLine key={i} n={lineStarts[chunkIdx].right + i} content={l} />);
    }
    const ci = conflictIndexMap[chunkIdx];
    const r = resolutions[ci];
    const bg = r.right === true ? RESOLVED_BG : r.right === false ? PAD_BG : CONFLICT_BG;
    const bd = r.right === true ? RESOLVED_BORDER : r.right === false ? 'transparent' : CONFLICT_BORDER;
    return (
      <>
        {chunk.theirsLines.map((l, i) => (
          <CodeLine key={i} n={lineStarts[chunkIdx].right + i} content={l} bg={bg} leftBorder={bd} />
        ))}
        {Array.from({ length: h - chunk.theirsLines.length }, (_, i) => <PadLine key={`p${i}`} />)}
      </>
    );
  }

  /** 渲染 Result 面板中某个 chunk 的内容 */
  function renderCenterChunk(chunk: Chunk, chunkIdx: number) {
    const h = chunkDisplayHeight(chunk);
    if (chunk.type === 'common') {
      return chunk.lines.map((l, i) => <CodeLine key={i} n={centerStarts[chunkIdx] + i} content={l} />);
    }
    const ci = conflictIndexMap[chunkIdx];
    const r = resolutions[ci];
    const resolved = isResolved(r);
    const result = getResultLines(chunk, r);
    const edited = editedResults[ci];
    const displayText = edited ?? result.join('\n');
    const displayLines = displayText ? displayText.split('\n') : [];

    if (resolved && displayLines.length > 0) {
      const textareaRows = Math.max(displayLines.length, 1);
      return (
        <div style={{
          background: RESOLVED_BG,
          borderLeft: `3px solid ${RESOLVED_BORDER}`,
          minHeight: h * LINE_H,
        }}>
          <textarea
            value={displayText}
            onChange={e => {
              setEditedResults(prev => {
                const next = [...prev];
                next[ci] = e.target.value;
                return next;
              });
            }}
            spellCheck={false}
            style={{
              width: '100%', boxSizing: 'border-box',
              height: textareaRows * LINE_H,
              fontFamily: 'var(--vscode-editor-font-family, monospace)',
              fontSize: 12, lineHeight: `${LINE_H}px`,
              background: 'transparent', color: 'inherit',
              border: 'none', outline: 'none', resize: 'none',
              padding: '0 4px 0 0', margin: 0,
              paddingLeft: GUTTER_W + 3,
              overflow: 'hidden',
            }}
          />
        </div>
      );
    }

    if (result.length > 0) {
      return (
        <>
          {result.map((l, i) => (
            <CodeLine key={i} n={centerStarts[chunkIdx] + i} content={l}
              bg={PENDING_BORDER ? 'rgba(255,180,0,0.08)' : undefined}
              leftBorder={PENDING_BORDER} />
          ))}
          {Array.from({ length: Math.max(0, h - result.length) }, (_, i) => <PadLine key={`p${i}`} />)}
        </>
      );
    }
    return Array.from({ length: h }, (_, i) => <PadLine key={`p${i}`} />);
  }

  /** 渲染 gutter 列中某个 chunk 对应的区域 */
  function renderGutterChunk(side: 'left' | 'right', chunk: Chunk, chunkIdx: number) {
    const h = chunkDisplayHeight(chunk) * LINE_H;
    if (chunk.type === 'common') {
      return <div key={chunkIdx} style={{ height: h }} />;
    }
    const ci = conflictIndexMap[chunkIdx];
    const r = resolutions[ci];
    const sideState = side === 'left' ? r.left : r.right;
    const pending = sideState === null;

    return (
      <div
        key={chunkIdx}
        ref={side === 'left' ? (el => { conflictRefs.current[ci] = el; }) : undefined}
        style={{
          height: h, display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', gap: 2,
          background: sideState === true ? RESOLVED_BG : sideState === false ? PAD_BG : undefined,
        }}
      >
        {pending && side === 'left' && (
          <>
            <IconBtn label="✕" title="Reject left" onClick={() => handleAction(ci, 'left', false)} muted />
            <IconBtn label="»" title="Apply left to result" onClick={() => handleAction(ci, 'left', true)} />
          </>
        )}
        {pending && side === 'right' && (
          <>
            <IconBtn label="«" title="Apply right to result" onClick={() => handleAction(ci, 'right', true)} />
            <IconBtn label="✕" title="Reject right" onClick={() => handleAction(ci, 'right', false)} muted />
          </>
        )}
        {!pending && (
          <IconBtn label="↩" title="Undo" onClick={() => handleAction(ci, side, null)} muted />
        )}
      </div>
    );
  }

  // ── Main layout ─────────────────────────────────────────────────────────────
  return (
    <div style={{
      display: 'flex', flexDirection: 'column', height: '100vh',
      fontFamily: 'var(--vscode-font-family)', fontSize: 12,
      color: 'var(--vscode-foreground)', background: 'var(--vscode-editor-background)',
    }}>

      {/* ── Toolbar ── */}
      <div style={{
        display: 'flex', gap: 6, padding: '5px 8px', alignItems: 'center',
        background: 'var(--vscode-sideBar-background)',
        borderBottom: '1px solid var(--vscode-sideBar-border)', flexShrink: 0,
      }}>
        <button className="secondary" onClick={() => navigateConflict(-1)}
          title="Previous conflict" style={{ padding: '2px 6px' }}>↑</button>
        <button className="secondary" onClick={() => navigateConflict(1)}
          title="Next conflict" style={{ padding: '2px 6px' }}>↓</button>

        <span style={{ fontSize: 11, color: 'var(--vscode-descriptionForeground)', marginLeft: 4 }}>
          Apply non-conflicting changes:
        </span>
        <button className="secondary" style={{ padding: '2px 8px', fontSize: 11 }}
          onClick={() => setResolutions(prev => prev.map(r => r.left === null ? { ...r, left: true } : r))}>Left</button>
        <button className="secondary" style={{ padding: '2px 8px', fontSize: 11 }}
          onClick={() => setResolutions(prev => prev.map(r => r.right === null ? { ...r, right: true } : r))}>Right</button>

        <span style={{ flex: 1 }} />
        <span style={{
          fontSize: 11,
          color: unresolvedCount > 0 ? 'var(--vscode-errorForeground)' : 'var(--vscode-gitDecoration-addedResourceForeground)',
        }}>
          {unresolvedCount === 0
            ? 'All conflicts resolved.'
            : `${conflictCount - unresolvedCount} of ${conflictCount} resolved — ${unresolvedCount} remaining`}
        </span>
        {toast && <span style={{ fontSize: 11, color: 'var(--vscode-descriptionForeground)', marginLeft: 8 }}>{toast}</span>}
      </div>

      {/* Scrollbar CSS for merge panels */}
      <style>{`
        .merge-hide-vbar::-webkit-scrollbar { width: 0; }
        .merge-no-scrollbar::-webkit-scrollbar { width: 0; height: 0; }
      `}</style>

      {/* ── Column headers + content: 5 固定列 ── */}
      <div style={{ flex: 1, display: 'flex', overflow: 'hidden' }}>

        {/* 左面板 */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{
            padding: '4px 8px', fontSize: 11, fontWeight: 600, flexShrink: 0,
            display: 'flex', gap: 6, alignItems: 'center',
            background: 'var(--vscode-sideBarSectionHeader-background)',
            borderBottom: '1px solid var(--vscode-sideBar-border)',
          }}>
            <span style={{ opacity: 0.55, fontSize: 12 }} title="Read-only">🔒</span>
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Changes from {oursLabel}
            </span>
          </div>
          <div ref={leftContentRef} className="merge-hide-vbar"
            style={{ flex: 1, overflow: 'auto' }}
            onScroll={e => syncScroll(e.currentTarget)}>
            {chunks.map((chunk, i) => <React.Fragment key={i}>{renderLeftChunk(chunk, i)}</React.Fragment>)}
          </div>
        </div>

        {/* 左 gutter（贯穿到底） */}
        <div style={{
          width: ACTION_COL_W, flexShrink: 0, display: 'flex', flexDirection: 'column',
          background: GUTTER_BG,
          borderLeft: '1px solid var(--vscode-sideBar-border)',
          borderRight: '1px solid var(--vscode-sideBar-border)',
          overflow: 'hidden',
        }}>
          <div style={{
            height: 27, flexShrink: 0,  // header 高度占位
            borderBottom: '1px solid var(--vscode-sideBar-border)',
          }} />
          <div ref={leftGutterRef} className="merge-no-scrollbar"
            style={{ flex: 1, overflow: 'auto' }}
            onScroll={e => syncScroll(e.currentTarget)}>
            {chunks.map((chunk, i) => renderGutterChunk('left', chunk, i))}
          </div>
        </div>

        {/* Result 面板 */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{
            padding: '4px 8px', fontSize: 11, fontWeight: 600, flexShrink: 0,
            display: 'flex', gap: 6, alignItems: 'center',
            background: 'var(--vscode-sideBarSectionHeader-background)',
            borderBottom: '1px solid var(--vscode-sideBar-border)',
          }}>
            <span style={{ flex: 1 }}>Result</span>
            {unresolvedCount === 0 && <span style={{ color: 'var(--vscode-gitDecoration-addedResourceForeground)' }}>✓</span>}
          </div>
          <div ref={centerContentRef} className="merge-hide-vbar"
            style={{ flex: 1, overflow: 'auto' }}
            onScroll={e => syncScroll(e.currentTarget)}>
            {chunks.map((chunk, i) => <React.Fragment key={i}>{renderCenterChunk(chunk, i)}</React.Fragment>)}
          </div>
        </div>

        {/* 右 gutter（贯穿到底） */}
        <div style={{
          width: ACTION_COL_W, flexShrink: 0, display: 'flex', flexDirection: 'column',
          background: GUTTER_BG,
          borderLeft: '1px solid var(--vscode-sideBar-border)',
          borderRight: '1px solid var(--vscode-sideBar-border)',
          overflow: 'hidden',
        }}>
          <div style={{
            height: 27, flexShrink: 0,
            borderBottom: '1px solid var(--vscode-sideBar-border)',
          }} />
          <div ref={rightGutterRef} className="merge-no-scrollbar"
            style={{ flex: 1, overflow: 'auto' }}
            onScroll={e => syncScroll(e.currentTarget)}>
            {chunks.map((chunk, i) => renderGutterChunk('right', chunk, i))}
          </div>
        </div>

        {/* 右面板 */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{
            padding: '4px 8px', fontSize: 11, fontWeight: 600, flexShrink: 0,
            display: 'flex', gap: 6, alignItems: 'center',
            background: 'var(--vscode-sideBarSectionHeader-background)',
            borderBottom: '1px solid var(--vscode-sideBar-border)',
          }}>
            <span style={{ opacity: 0.55, fontSize: 12 }} title="Read-only">🔒</span>
            <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Changes from {theirsLabel}
            </span>
          </div>
          <div ref={rightContentRef}
            style={{ flex: 1, overflow: 'auto' }}
            onScroll={e => syncScroll(e.currentTarget)}>
            {chunks.map((chunk, i) => <React.Fragment key={i}>{renderRightChunk(chunk, i)}</React.Fragment>)}
          </div>
        </div>
      </div>

      {/* ── Bottom actions ── */}
      <div style={{
        display: 'flex', padding: '8px 12px', gap: 8,
        background: 'var(--vscode-sideBar-background)',
        borderTop: '1px solid var(--vscode-sideBar-border)',
        flexShrink: 0, justifyContent: 'space-between', alignItems: 'center',
      }}>
        <button className="secondary" onClick={() => acceptAll('left')}>Accept Left</button>
        <div style={{ display: 'flex', gap: 8 }}>
          <button onClick={handleApply} disabled={unresolvedCount > 0}
            title={unresolvedCount > 0 ? `${unresolvedCount} conflict(s) still unresolved` : 'Save and mark as resolved'}>
            Apply
          </button>
          <button className="secondary" onClick={() => postMessage({ type: 'closeView' })}>Cancel</button>
        </div>
        <button className="secondary" onClick={() => acceptAll('right')}>Accept Right</button>
      </div>
    </div>
  );
}
