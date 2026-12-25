import React, { useEffect, useState, useCallback } from 'react';
import { parseDiff, SideBySideHunk } from './diffParser';
import DiffViewer from './DiffViewer';
import { postMessage, onMessage } from '../shared/vscodeApi';
import { ExtensionMessage } from '../shared/types';
import './styles.css';

interface DiffState {
  path: string;
  hash: string;
  hunks: SideBySideHunk[];
}

export default function App() {
  const [state, setState] = useState<DiffState | null>(null);
  const [currentHunkIdx, setCurrentHunkIdx] = useState(0);

  useEffect(() => {
    const unsub = onMessage((msg: ExtensionMessage) => {
      if (msg.type === 'loadDiff') {
        setState({ path: msg.path, hash: msg.hash, hunks: parseDiff(msg.raw) });
        setCurrentHunkIdx(0);
      }
    });
    postMessage({ type: 'ready' });
    return unsub;
  }, []);

  // 上一处/下一处改动；到头了就切到上一个/下一个文件
  const navigate = useCallback((delta: 1 | -1) => {
    if (!state) return;
    const idx = currentHunkIdx + delta;
    if (idx < 0 || idx >= state.hunks.length) {
      postMessage({ type: 'openAdjacentFileDiff', direction: delta > 0 ? 'next' : 'prev' });
      return;
    }
    setCurrentHunkIdx(idx);
    document.getElementById(`hunk-${state.hunks[idx].id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [state, currentHunkIdx]);

  if (!state) {
    return (
      <div className="diff-app">
        <div className="diff-empty">Select a file to view its diff</div>
      </div>
    );
  }

  const { path, hash, hunks } = state;

  return (
    <div className="diff-app">
      <div className="diff-nav-bar">
        <button className="nav-btn" title="上一处修改" onClick={() => navigate(-1)}>↑</button>
        <button className="nav-btn" title="下一处修改" onClick={() => navigate(1)}>↓</button>
        <button className="nav-btn" title="在编辑器中打开" onClick={() => postMessage({ type: 'openInEditor', path })}>✏</button>
        <span className="nav-hint">{hunks.length > 0 ? `${currentHunkIdx + 1} / ${hunks.length}` : ''}</span>
      </div>
      <DiffViewer
        hunks={hunks}
        onRevert={hunkPatch => postMessage({ type: 'revertHunk', path, hunkPatch })}
        filePath={path}
        hash={hash}
      />
    </div>
  );
}
