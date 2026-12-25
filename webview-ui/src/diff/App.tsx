import React, { useEffect, useState, useCallback, useRef } from 'react';
import { parseDiff, SideBySideHunk } from './diffParser';
import DiffViewer from './DiffViewer';
import { postMessage, onMessage } from '../shared/vscodeApi';
import { ExtensionMessage, WebviewMessage } from '../shared/types';
import './styles.css';

interface DiffState {
  path: string;
  hash: string;
  isStaged: boolean;
  hunks: SideBySideHunk[];
  selectedChunks: Set<string>;
  totalChunks: number;
}

/** Cache key: "path|hash" */
function cacheKey(path: string, hash: string) { return `${path}|${hash}`; }

export default function App() {
  const [state, setState] = useState<DiffState | null>(null);
  const [currentHunkIdx, setCurrentHunkIdx] = useState(0);
  // Per-file chunk selection cache: cacheKey → Set<chunkKey>
  const selectionCache = useRef<Map<string, Set<string>>>(new Map());

  useEffect(() => {
    const unsub = onMessage((msg: ExtensionMessage) => {
      if (msg.type === 'loadDiff') {
        // Save current selection before switching
        setState(prev => {
          if (prev) {
            selectionCache.current.set(cacheKey(prev.path, prev.hash), prev.selectedChunks);
          }
          return prev;
        });

        const hunks = parseDiff(msg.raw);
        // Collect all chunk keys: "hunkId:chunkIndex"
        const allChunkKeys = new Set<string>();
        for (const hunk of hunks) {
          const seen = new Set<number>();
          for (const row of hunk.rows) {
            if (row.chunkIndex != null && !seen.has(row.chunkIndex)) {
              seen.add(row.chunkIndex);
              allChunkKeys.add(`${hunk.id}:${row.chunkIndex}`);
            }
          }
        }

        // Restore cached selection if available, otherwise select all
        const key = cacheKey(msg.path, msg.hash);
        const cached = selectionCache.current.get(key);
        // Only restore keys that still exist in the new diff
        const restored = cached
          ? new Set([...cached].filter(k => allChunkKeys.has(k)))
          : allChunkKeys;

        setState({
          path: msg.path,
          hash: msg.hash,
          isStaged: msg.isStaged,
          hunks,
          selectedChunks: restored,
          totalChunks: allChunkKeys.size,
        });
        setCurrentHunkIdx(0);
      } else if (msg.type === 'setAllHunksSelected') {
        setState(prev => {
          if (!prev) return prev;
          let next: Set<string>;
          if (msg.checked) {
            next = new Set<string>();
            for (const hunk of prev.hunks) {
              const seen = new Set<number>();
              for (const row of hunk.rows) {
                if (row.chunkIndex != null && !seen.has(row.chunkIndex)) {
                  seen.add(row.chunkIndex);
                  next.add(`${hunk.id}:${row.chunkIndex}`);
                }
              }
            }
          } else {
            next = new Set<string>();
          }
          selectionCache.current.set(cacheKey(prev.path, prev.hash), next);
          postMessage({
            type: 'hunkSelectionChange',
            path: prev.path,
            selectedCount: next.size,
            totalCount: prev.totalChunks,
          } as WebviewMessage);
          return { ...prev, selectedChunks: next };
        });
      }
    });
    postMessage({ type: 'ready' });
    return unsub;
  }, []);

  const handleNavPrev = useCallback(() => {
    if (!state) return;
    if (currentHunkIdx <= 0) {
      postMessage({ type: 'openAdjacentFileDiff', direction: 'prev' } as WebviewMessage);
      return;
    }
    const idx = currentHunkIdx - 1;
    setCurrentHunkIdx(idx);
    document.getElementById(`hunk-${state.hunks[idx].id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [state, currentHunkIdx]);

  const handleNavNext = useCallback(() => {
    if (!state) return;
    if (currentHunkIdx >= state.hunks.length - 1) {
      postMessage({ type: 'openAdjacentFileDiff', direction: 'next' } as WebviewMessage);
      return;
    }
    const idx = currentHunkIdx + 1;
    setCurrentHunkIdx(idx);
    document.getElementById(`hunk-${state.hunks[idx].id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [state, currentHunkIdx]);

  const handleOpenInEditor = useCallback(() => {
    if (!state) return;
    postMessage({ type: 'openInEditor', path: state.path } as WebviewMessage);
  }, [state]);

  const handleChunkToggle = useCallback((chunkKey: string) => {
    setState(prev => {
      if (!prev) return prev;
      const next = new Set(prev.selectedChunks);
      if (next.has(chunkKey)) next.delete(chunkKey);
      else next.add(chunkKey);
      selectionCache.current.set(cacheKey(prev.path, prev.hash), next);
      postMessage({
        type: 'hunkSelectionChange',
        path: prev.path,
        selectedCount: next.size,
        totalCount: prev.totalChunks,
      } as WebviewMessage);
      return { ...prev, selectedChunks: next };
    });
  }, []);

  const handleRevert = useCallback((
    hunkId: number,
    hunkPatch: string,
    filePath: string,
    hash: string,
    isStaged: boolean
  ) => {
    postMessage({
      type: 'revertHunk',
      path: filePath,
      hash,
      isStaged,
      hunkPatch,
    } as WebviewMessage);
  }, []);

  if (!state) {
    return (
      <div className="diff-app">
        <div className="diff-empty">Select a file to view its diff</div>
      </div>
    );
  }

  const { path, hash, isStaged, hunks, selectedChunks } = state;
  const fileName = path.split('/').pop() ?? path;
  const label = isStaged ? 'Staged' : hash === 'UNSTAGED' ? 'Unstaged' : hash.slice(0, 7);

  return (
    <div className="diff-app">
      <div className="diff-nav-bar">
        <button className="nav-btn" title="上一处修改" onClick={handleNavPrev}>↑</button>
        <button className="nav-btn" title="下一处修改" onClick={handleNavNext}>↓</button>
        <button className="nav-btn" title="在编辑器中打开" onClick={handleOpenInEditor} disabled={!state}>✏</button>
        <span className="nav-hint">{hunks.length > 0 ? `${currentHunkIdx + 1} / ${hunks.length}` : ''}</span>
      </div>
      <DiffViewer
        hunks={hunks}
        selectedChunks={selectedChunks}
        onChunkToggle={handleChunkToggle}
        onRevert={handleRevert}
        filePath={path}
        hash={hash}
        isStaged={isStaged}
      />
    </div>
  );
}
