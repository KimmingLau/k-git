import React, { useEffect, useState } from 'react';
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
  setFiles: (f: StatusFile[]) => void;
  setBranches: (b: BranchInfo[]) => void;
  setToast: (t: string) => void;
  setHunkSelection: (path: string, selected: number, total: number) => void;
}

export const useStore = create<SidebarState>((set) => ({
  files: [],
  branches: [],
  toast: '',
  hunkSelections: {},
  setFiles: (files) => set({ files }),
  setBranches: (branches) => set({ branches }),
  setToast: (toast) => set({ toast }),
  setHunkSelection: (path, selected, total) =>
    set(state => ({
      hunkSelections: { ...state.hunkSelections, [path]: { selected, total } },
    })),
}));

export default function App() {
  const { setFiles, setBranches, setToast, setHunkSelection } = useStore();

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
      }
    });
    postMessage({ type: 'getStatus' });
    postMessage({ type: 'getBranches' });
    return unsub;
  }, []);

  return (
    <div className="sidebar-root">
      <CommitSection />
      <BranchSection />
    </div>
  );
}
