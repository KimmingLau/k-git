import { create } from 'zustand';
import { CommitNode, CommitDetail } from '../shared/types';

export interface Store {
  commits: CommitNode[];
  activeBranch: string;
  selectedCommit: CommitNode | null;
  commitDetail: CommitDetail | null;
  author: string;
  search: string;
  loading: boolean;
  toast: string;

  setCommits: (c: CommitNode[]) => void;
  setActiveBranch: (b: string) => void;
  setSelectedCommit: (c: CommitNode | null) => void;
  setCommitDetail: (d: CommitDetail) => void;
  setFilter: (f: Partial<{ author: string; search: string }>) => void;
  setLoading: (v: boolean) => void;
  setToast: (msg: string) => void;
}

export const useStore = create<Store>((set) => ({
  commits: [],
  activeBranch: '',
  selectedCommit: null,
  commitDetail: null,
  author: '',
  search: '',
  loading: false,
  toast: '',

  // 刷新后如果之前选中的提交还在，就保持选中
  setCommits: (commits) =>
    set((s) => {
      const stillThere = s.selectedCommit && commits.find(c => c.hash === s.selectedCommit!.hash);
      return stillThere
        ? { commits, selectedCommit: stillThere }
        : { commits, selectedCommit: null, commitDetail: null };
    }),
  setActiveBranch: (activeBranch) => set({ activeBranch }),
  setSelectedCommit: (selectedCommit) => set({ selectedCommit, commitDetail: null }),
  setCommitDetail: (commitDetail) => set({ commitDetail }),
  setFilter: (f) => set(f),
  setLoading: (loading) => set({ loading }),
  setToast: (toast) => set({ toast }),
}));
