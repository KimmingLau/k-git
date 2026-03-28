// Shared types between extension host and webview

export interface CommitNode {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  authorEmail: string;
  date: string;
  dateRelative: string;
  parents: string[];
  refs: string[]; // branch/tag names
  // Graph layout info
  lane: number;
  laneColor: string;
  mergeLines: MergeLine[];
  isHead: boolean;
}

export interface MergeLine {
  fromLane: number;
  toLane: number;
  rowIndex: number;
  type: 'merge' | 'fork';
}

export interface GraphColumn {
  lane: number;
  color: string;
  active: boolean; // is there a branch passing through this row?
}

export interface CommitDetail {
  hash: string;
  subject: string;
  body: string;
  author: string;
  authorEmail: string;
  date: string;
  parents: string[];
  files: ChangedFile[];
  stats: { insertions: number; deletions: number; files: number };
}

export interface ChangedFile {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'copied';
  oldPath?: string;
  insertions: number;
  deletions: number;
  diff?: string;
}

export interface BranchInfo {
  name: string;
  isHead: boolean;
  isRemote: boolean;
  upstream?: string;
  ahead: number;
  behind: number;
  lastCommitHash: string;
  lastCommitSubject: string;
  lastCommitDate: string;
}

export interface StatusFile {
  path: string;
  staged: boolean;
  unstaged: boolean;
  index: FileStatus;
  working: FileStatus;
}

export type FileStatus = '?' | 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | ' ';

export interface MergeConflict {
  path: string;
  ours: string;
  base: string;
  theirs: string;
}

// Messages from extension to webview
export type ExtensionMessage =
  | { type: 'loadCommits'; commits: CommitNode[]; totalCount: number }
  | { type: 'loadCommitDetail'; detail: CommitDetail }
  | { type: 'loadFileDiff'; path: string; diff: string }
  | { type: 'loadStatus'; files: StatusFile[] }
  | { type: 'loadBranches'; branches: BranchInfo[] }
  | { type: 'loadLogBranches'; branches: BranchInfo[] }
  | { type: 'loadMergeConflict'; conflict: MergeConflict }
  | { type: 'operationResult'; success: boolean; message: string }
  | { type: 'setLoading'; loading: boolean }
  | { type: 'setActiveBranch'; branch: string }
  | { type: 'loadDiff'; path: string; hash: string; raw: string; isStaged: boolean }
  | { type: 'setAllHunksSelected'; checked: boolean }
  | { type: 'fileHunkSelection'; path: string; selectedCount: number; totalCount: number };

// Messages from webview to extension
export type WebviewMessage =
  | { type: 'getCommits'; branch?: string; author?: string; search?: string; maxCount?: number }
  | { type: 'getLogBranches' }
  | { type: 'getCommitDetail'; hash: string }
  | { type: 'getFileDiff'; hash: string; path: string }
  | { type: 'getStatus' }
  | { type: 'getBranches' }
  | { type: 'stageFile'; path: string }
  | { type: 'unstageFile'; path: string; isNew?: boolean }
  | { type: 'intentToAdd'; path: string }
  | { type: 'deleteFile'; path: string }
  | { type: 'rollbackFile'; path: string; staged: boolean }
  | { type: 'stageAll' }
  | { type: 'unstageAll' }
  | { type: 'commit'; message: string; amend?: boolean; signoff?: boolean }
  | { type: 'checkout'; ref: string }
  | { type: 'createBranch'; name: string; from?: string }
  | { type: 'deleteBranch'; name: string; force?: boolean; remote?: boolean }
  | { type: 'merge'; branch: string }
  | { type: 'rebase'; branch: string }
  | { type: 'cherryPick'; hash: string }
  | { type: 'revert'; hash: string }
  | { type: 'push'; remote?: string; branch?: string; force?: boolean }
  | { type: 'pull'; remote?: string; branch?: string }
  | { type: 'fetch'; remote?: string; all?: boolean }
  | { type: 'saveMergeResult'; path: string; content: string }
  | { type: 'markResolved'; path: string }
  | { type: 'hunkSelectionChange'; path: string; selectedCount: number; totalCount: number }
  | { type: 'revertHunk'; path: string; hash: string; isStaged: boolean; hunkPatch: string }
  | { type: 'navigateToChange'; path: string; line: number }
  | { type: 'openInEditor'; path: string }
  | { type: 'openAdjacentFileDiff'; direction: 'prev' | 'next' };
