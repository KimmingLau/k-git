import React, { useEffect, useState, useCallback } from 'react';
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
  selectedHunks: Set<number>;
}

export default function App() {
  const [state, setState] = useState<DiffState | null>(null);
  const [currentHunkIdx, setCurrentHunkIdx] = useState(0);

  useEffect(() => {
    const unsub = onMessage((msg: ExtensionMessage) => {
      if (msg.type === 'loadDiff') {
        const hunks = parseDiff(msg.raw);
        const allIds = new Set(hunks.map(h => h.id));
        setState({
          path: msg.path,
          hash: msg.hash,
          isStaged: msg.isStaged,
          hunks,
          selectedHunks: allIds,
        });
        setCurrentHunkIdx(0);
      } else if (msg.type === 'setAllHunksSelected') {
        setState(prev => {
          if (!prev) return prev;
          const next = msg.checked
            ? new Set(prev.hunks.map(h => h.id))
            : new Set<number>();
          postMessage({
            type: 'hunkSelectionChange',
            path: prev.path,
            selectedCount: next.size,
            totalCount: prev.hunks.length,
          } as WebviewMessage);
          return { ...prev, selectedHunks: next };
        });
      }
    });
    return unsub;
  }, []);

  const handleNavPrev = useCallback(() => {
    if (!state || state.hunks.length === 0) return;
    if (currentHunkIdx <= 0) {
      postMessage({ type: 'openAdjacentFileDiff', direction: 'prev' } as WebviewMessage);
      return;
    }
    const idx = currentHunkIdx - 1;
    setCurrentHunkIdx(idx);
    document.getElementById(`hunk-${state.hunks[idx].id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [state, currentHunkIdx]);

  const handleNavNext = useCallback(() => {
    if (!state || state.hunks.length === 0) return;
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

  const handleHunkToggle = useCallback((hunkId: number) => {
    setState(prev => {
      if (!prev) return prev;
      const next = new Set(prev.selectedHunks);
      if (next.has(hunkId)) {
        next.delete(hunkId);
      } else {
        next.add(hunkId);
      }
      postMessage({
        type: 'hunkSelectionChange',
        path: prev.path,
        selectedCount: next.size,
        totalCount: prev.hunks.length,
      } as WebviewMessage);
      return { ...prev, selectedHunks: next };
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

  const { path, hash, isStaged, hunks, selectedHunks } = state;
  const fileName = path.split('/').pop() ?? path;
  const label = isStaged ? 'Staged' : hash === 'UNSTAGED' ? 'Unstaged' : hash.slice(0, 7);

  return (
    <div className="diff-app">
      <div className="diff-nav-bar">
        <button className="nav-btn" title="上一处修改" onClick={handleNavPrev} disabled={!state || hunks.length <= 1}>↑</button>
        <button className="nav-btn" title="下一处修改" onClick={handleNavNext} disabled={!state || hunks.length <= 1}>↓</button>
        <button className="nav-btn" title="在编辑器中打开" onClick={handleOpenInEditor} disabled={!state}>✏</button>
        <span className="nav-hint">{hunks.length > 0 ? `${currentHunkIdx + 1} / ${hunks.length}` : ''}</span>
      </div>
      <DiffViewer
        hunks={hunks}
        selectedHunks={selectedHunks}
        onHunkToggle={handleHunkToggle}
        onRevert={handleRevert}
        filePath={path}
        hash={hash}
        isStaged={isStaged}
      />
    </div>
  );
}
