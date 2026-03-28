import { create } from 'zustand';
import {
  CommitNode, CommitDetail, BranchInfo,
  StatusFile, ChangedFile, MergeConflict,
} from '../shared/types';

export interface Store {
  // ── Commit 区域 ──────────────────────────────────────────
  files: StatusFile[];
  selectedStagedFile: string | null;
  workingDiff: string;
  commitMsg: string;
  amend: boolean;
  signoff: boolean;

  // ── Log 区域 ────────────────────────────────────────────
  commits: CommitNode[];
  totalCount: number;
  logBranches: BranchInfo[];
  activeBranch: string;
  selectedCommit: CommitNode | null;
  commitDetail: CommitDetail | null;
  fileDiffs: Record<string, string>;
  author: string;
  search: string;

  // ── 公共 ────────────────────────────────────────────────
  loading: boolean;
  toast: string;

  // ── Setters ─────────────────────────────────────────────
  setFiles: (f: StatusFile[]) => void;
  setSelectedStagedFile: (p: string | null) => void;
  setWorkingDiff: (d: string) => void;
  setCommitMsg: (m: string) => void;
  setAmend: (v: boolean) => void;
  setSignoff: (v: boolean) => void;

  setCommits: (c: CommitNode[], total: number) => void;
  setLogBranches: (b: BranchInfo[]) => void;
  setActiveBranch: (b: string) => void;
  setSelectedCommit: (c: CommitNode | null) => void;
  setCommitDetail: (d: CommitDetail) => void;
  setFileDiff: (path: string, diff: string) => void;
  setFilter: (f: Partial<{ author: string; search: string }>) => void;

  setLoading: (v: boolean) => void;
  setToast: (msg: string) => void;
}

export const useStore = create<Store>((set) => ({
  files: [],
  selectedStagedFile: null,
  workingDiff: '',
  commitMsg: '',
  amend: false,
  signoff: false,

  commits: [],
  totalCount: 0,
  logBranches: [],
  activeBranch: '',
  selectedCommit: null,
  commitDetail: null,
  fileDiffs: {},
  author: '',
  search: '',

  loading: false,
  toast: '',

  setFiles: (files) => set({ files }),
  setSelectedStagedFile: (p) => set({ selectedStagedFile: p, workingDiff: '' }),
  setWorkingDiff: (workingDiff) => set({ workingDiff }),
  setCommitMsg: (commitMsg) => set({ commitMsg }),
  setAmend: (amend) => set({ amend }),
  setSignoff: (signoff) => set({ signoff }),

  setCommits: (commits, totalCount) =>
    set({ commits, totalCount, selectedCommit: null, commitDetail: null }),
  setLogBranches: (logBranches) => set({ logBranches }),
  setActiveBranch: (activeBranch) => set({ activeBranch }),
  setSelectedCommit: (selectedCommit) =>
    set({ selectedCommit, commitDetail: null }),
  setCommitDetail: (commitDetail) => set({ commitDetail }),
  setFileDiff: (path, diff) =>
    set((s) => ({ fileDiffs: { ...s.fileDiffs, [path]: diff } })),
  setFilter: (f) => set(f as Partial<Store>),

  setLoading: (loading) => set({ loading }),
  setToast: (toast) => set({ toast }),
}));
