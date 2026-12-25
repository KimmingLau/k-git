import { create } from 'zustand';
import { BranchInfo, ChangeEntry, OperationKind } from '../shared/types';

interface SidebarState {
  changes: ChangeEntry[];
  /** 仓库停在哪个没做完的操作上 */
  operation?: OperationKind;
  /** 当前分支名；没有指向分支时是 undefined */
  branch?: string;
  branches: BranchInfo[];
  /** 数据是否已经从扩展加载过一次，用来区分"还在加载"和"没有改动" */
  loaded: boolean;
  setChanges: (changes: ChangeEntry[], operation?: OperationKind, branch?: string) => void;
  setBranches: (branches: BranchInfo[]) => void;
}

export const useStore = create<SidebarState>(set => ({
  changes: [],
  branches: [],
  loaded: false,
  setChanges: (changes, operation, branch) => set({ changes, operation, branch, loaded: true }),
  setBranches: branches => set({ branches }),
}));
