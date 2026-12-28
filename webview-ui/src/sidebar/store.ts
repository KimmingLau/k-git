import { create } from 'zustand';
import { BranchInfo, ChangeEntry, OperationKind, RepositoryInfo, StashInfo, TagInfo } from '../shared/types';

interface SidebarState {
  changes: ChangeEntry[];
  /** 仓库停在哪个没做完的操作上 */
  operation?: OperationKind;
  /** 当前分支名；没有指向分支时是 undefined */
  branch?: string;
  /** 有冲突文件时，冲突两边的名字 */
  conflictLabels?: { ours: string; theirs: string };
  /** 合并进行中时 git 准备好的提交说明 */
  mergeMessage?: string;
  branches: BranchInfo[];
  tags: TagInfo[];
  stashes: StashInfo[];
  /** 收藏的分支名 */
  favorites: string[];
  /** Git Log 正在看哪个分支或 tag 的历史 */
  logBranch?: string;
  /** Git Log 是否在独立窗口里；在的话分支区显示在那边 */
  logInWindow: boolean;
  /** 工作区里的仓库，以及当前是哪个 */
  repositories: RepositoryInfo[];
  activeRepository?: string;
  /** 数据是否已经从扩展加载过一次，用来区分"还在加载"和"没有改动" */
  loaded: boolean;
  setChanges: (data: Pick<SidebarState, 'changes' | 'operation' | 'branch' | 'conflictLabels' | 'mergeMessage'>) => void;
  setRefs: (refs: Pick<SidebarState, 'branches' | 'tags' | 'stashes' | 'favorites'>) => void;
  setLogBranch: (branch?: string) => void;
  setLogInWindow: (inWindow: boolean) => void;
  setRepositories: (repositories: RepositoryInfo[], active?: string) => void;
}

export const useStore = create<SidebarState>(set => ({
  changes: [],
  branches: [],
  tags: [],
  stashes: [],
  favorites: [],
  logInWindow: false,
  repositories: [],
  loaded: false,
  setChanges: data => set({ ...data, loaded: true }),
  setRefs: refs => set(refs),
  setLogBranch: logBranch => set({ logBranch }),
  setLogInWindow: logInWindow => set({ logInWindow }),
  setRepositories: (repositories, activeRepository) => set({ repositories, activeRepository }),
}));
