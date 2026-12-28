import { create } from 'zustand';
import { BranchInfo, ChangedFile, CommitDetail, CommitNode, LogFilters, RepositoryInfo, StashInfo, TagInfo } from '../shared/types';

interface LogState {
  commits: CommitNode[];
  /** 还有更早的提交没加载 */
  hasMore: boolean;
  filters: LogFilters;
  branches: BranchInfo[];
  /** 下面三项只有在独立窗口里才有，显示在分支区 */
  tags: TagInfo[];
  stashes: StashInfo[];
  /** 收藏的分支名 */
  favorites: string[];
  /** 当前 git 用户的名字，用于"只看我的提交" */
  userName?: string;
  /** 列表里的时间显示成具体日期还是"3 天前" */
  dateFormat: 'absolute' | 'relative';
  loading: boolean;
  /** 工作区里的仓库，以及当前是哪个 */
  repositories: RepositoryInfo[];
  activeRepository?: string;
  /** 数据是否已经加载过一次 */
  loaded: boolean;
  /** 选中的提交 hash，可多选 */
  selected: string[];
  /** 选中单个提交时它的详情 */
  detail?: CommitDetail;
  /** "和工作区比较"的结果；有值时详情面板显示它 */
  comparison?: { hash: string; files: ChangedFile[] };
  /** 详情面板是否显示：点提交时打开，点关闭按钮或没有选中的提交时关闭 */
  detailsOpen: boolean;

  setCommits: (commits: CommitNode[], hasMore: boolean, filters: LogFilters, userName?: string, dateFormat?: 'absolute' | 'relative') => void;
  setBranches: (branches: BranchInfo[]) => void;
  setRefs: (refs: Pick<LogState, 'branches' | 'tags' | 'stashes' | 'favorites'>) => void;
  setRepositories: (repositories: RepositoryInfo[], active?: string) => void;
  setLoading: (loading: boolean) => void;
  select: (hashes: string[]) => void;
  setDetail: (detail: CommitDetail) => void;
  setComparison: (hash: string, files: ChangedFile[]) => void;
  setDetailsOpen: (open: boolean) => void;
}

/** 详情面板还缺哪个提交的详情：只选中了一个提交、又没有它的详情时返回它的 hash */
export function missingDetailHash({ selected, detail, comparison }: LogState): string | undefined {
  return selected.length === 1 && !detail && !comparison ? selected[0] : undefined;
}

export const useStore = create<LogState>(set => ({
  commits: [],
  hasMore: false,
  filters: {},
  branches: [],
  tags: [],
  stashes: [],
  favorites: [],
  repositories: [],
  dateFormat: 'absolute',
  loading: false,
  loaded: false,
  selected: [],
  detailsOpen: false,

  // 刷新后还在列表里的提交保持选中
  setCommits: (commits, hasMore, filters, userName, dateFormat = 'absolute') => set(state => {
    const existing = new Set(commits.map(commit => commit.hash));
    const selected = state.selected.filter(hash => existing.has(hash));
    const keepDetail = selected.length === state.selected.length;
    const comparison = keepDetail ? state.comparison : undefined;
    return {
      commits, hasMore, filters, userName, dateFormat, loaded: true, selected, comparison,
      detail: keepDetail ? state.detail : undefined,
      detailsOpen: state.detailsOpen && (selected.length > 0 || comparison !== undefined),
    };
  }),
  setBranches: branches => set({ branches }),
  setRefs: refs => set(refs),
  setRepositories: (repositories, activeRepository) => set({ repositories, activeRepository }),
  setLoading: loading => set({ loading }),
  select: hashes => set(state => ({
    selected: hashes,
    // 换了选中的提交，旧的详情就不对了；同一个提交重复点击则保留
    detail: hashes.length === 1 && state.detail?.hash === hashes[0] ? state.detail : undefined,
    comparison: undefined,
    detailsOpen: state.detailsOpen && hashes.length > 0,
  })),
  setDetail: detail => set({ detail }),
  // 同时清掉提交的详情：之后再点这个提交会重新读取，控制器里记的文件列表才会跟着换回来
  setComparison: (hash, files) => set({ comparison: { hash, files }, detail: undefined, detailsOpen: true }),
  setDetailsOpen: detailsOpen => set({ detailsOpen }),
}));
