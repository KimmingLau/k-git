import { create } from 'zustand';
import { BranchInfo, ChangedFile, CommitDetail, CommitNode, LogFilters } from '../shared/types';

interface LogState {
  commits: CommitNode[];
  /** 还有更早的提交没加载 */
  hasMore: boolean;
  filters: LogFilters;
  branches: BranchInfo[];
  /** 当前 git 用户的名字，用于"只看我的提交" */
  userName?: string;
  loading: boolean;
  /** 数据是否已经加载过一次 */
  loaded: boolean;
  /** 选中的提交 hash，可多选 */
  selected: string[];
  /** 选中单个提交时它的详情 */
  detail?: CommitDetail;
  /** "和工作区比较"的结果；有值时详情面板显示它 */
  comparison?: { hash: string; files: ChangedFile[] };

  setCommits: (commits: CommitNode[], hasMore: boolean, filters: LogFilters, userName?: string) => void;
  setBranches: (branches: BranchInfo[]) => void;
  setLoading: (loading: boolean) => void;
  select: (hashes: string[]) => void;
  setDetail: (detail: CommitDetail) => void;
  setComparison: (hash: string, files: ChangedFile[]) => void;
}

export const useStore = create<LogState>(set => ({
  commits: [],
  hasMore: false,
  filters: {},
  branches: [],
  loading: false,
  loaded: false,
  selected: [],

  // 刷新后还在列表里的提交保持选中
  setCommits: (commits, hasMore, filters, userName) => set(state => {
    const existing = new Set(commits.map(commit => commit.hash));
    const selected = state.selected.filter(hash => existing.has(hash));
    const keepDetail = selected.length === state.selected.length;
    return {
      commits, hasMore, filters, userName, loaded: true, selected,
      detail: keepDetail ? state.detail : undefined,
      comparison: keepDetail ? state.comparison : undefined,
    };
  }),
  setBranches: branches => set({ branches }),
  setLoading: loading => set({ loading }),
  select: hashes => set(state => ({
    selected: hashes,
    // 换了选中的提交，旧的详情就不对了；同一个提交重复点击则保留
    detail: hashes.length === 1 && state.detail?.hash === hashes[0] ? state.detail : undefined,
    comparison: undefined,
  })),
  setDetail: detail => set({ detail }),
  setComparison: (hash, files) => set({ comparison: { hash, files } }),
}));
