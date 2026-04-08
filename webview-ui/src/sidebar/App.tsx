import React, { useEffect, useState, useRef, useCallback } from 'react';
import { create } from 'zustand';
import { StatusFile, BranchInfo, ExtensionMessage } from '../shared/types';
import { postMessage, onMessage } from '../shared/vscodeApi';
import CommitSection from './CommitSection';
import BranchSection from './BranchSection';

interface SidebarState {
  files: StatusFile[];
  branches: BranchInfo[];
  toast: string;
  hunkSelections: Record<string, { selected: number; total: number }>;
  lastCommitMessage: string;
  setFiles: (f: StatusFile[]) => void;
  setBranches: (b: BranchInfo[]) => void;
  setToast: (t: string) => void;
  setHunkSelection: (path: string, selected: number, total: number) => void;
  setLastCommitMessage: (m: string) => void;
}

export const useStore = create<SidebarState>((set) => ({
  files: [],
  branches: [],
  toast: '',
  hunkSelections: {},
  lastCommitMessage: '',
  setFiles: (files) => set({ files }),
  setBranches: (branches) => set({ branches }),
  setToast: (toast) => set({ toast }),
  setHunkSelection: (path, selected, total) =>
    set(state => ({
      hunkSelections: { ...state.hunkSelections, [path]: { selected, total } },
    })),
  setLastCommitMessage: (lastCommitMessage) => set({ lastCommitMessage }),
}));

const MIN_H = 80;
const DEFAULT_H = 320;

export default function App() {
  const { setFiles, setBranches, setToast, setHunkSelection, setLastCommitMessage } = useStore();
  const [commitHeight, setCommitHeight] = useState(DEFAULT_H);
  const isDragging = useRef(false);
  const dragStartY = useRef(0);
  const dragStartH = useRef(0);

  useEffect(() => {
    const unsub = onMessage((msg: ExtensionMessage) => {
      switch (msg.type) {
        case 'loadStatus':   setFiles(msg.files); break;
        case 'loadBranches': setBranches(msg.branches); break;
        case 'operationResult':
          setToast(msg.message);
          setTimeout(() => setToast(''), 3000);
          break;
        case 'fileHunkSelection':
          setHunkSelection(msg.path, msg.selectedCount, msg.totalCount);
          break;
        case 'loadLastCommitMessage':
          setLastCommitMessage(msg.message);
          break;
      }
    });
    postMessage({ type: 'getStatus' });
    postMessage({ type: 'getBranches' });
    return unsub;
  }, []);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!isDragging.current) return;
      const delta = e.clientY - dragStartY.current;
      const maxH = window.innerHeight - MIN_H;
      setCommitHeight(Math.max(MIN_H, Math.min(maxH, dragStartH.current + delta)));
    };
    const onUp = () => { isDragging.current = false; };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  const onDragStart = useCallback((e: React.MouseEvent) => {
    isDragging.current = true;
    dragStartY.current = e.clientY;
    dragStartH.current = commitHeight;
    e.preventDefault();
  }, [commitHeight]);

  return (
    <div className="sidebar-root">
      <div className="commit-pane" style={{ height: commitHeight }}>
        <CommitSection />
      </div>
      <div className="resize-handle" onMouseDown={onDragStart} />
      <div className="branch-pane">
        <BranchSection />
      </div>
    </div>
  );
}
