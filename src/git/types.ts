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
  passThrough: Array<{ lane: number; color: string }>;
  isHead: boolean;
}

/** 还没有计算图布局的提交 */
export type RawCommit = Omit<CommitNode, 'lane' | 'laneColor' | 'mergeLines' | 'passThrough'>;

export interface MergeLine {
  fromLane: number;
  toLane: number;
  rowIndex: number;
  type: 'merge' | 'fork';
  color: string;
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
  /** 重命名或复制时的原路径 */
  oldPath?: string;
  staged: boolean;
  unstaged: boolean;
  conflict: boolean;
  index: FileStatus;
  working: FileStatus;
}

export type FileStatus = '?' | 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | ' ';

export interface MergeConflict {
  path: string;
  ours: string;
  base: string;
  theirs: string;
  raw: string; // file on disk with conflict markers (<<<<<<< / ======= / >>>>>>>)
}

/** 每条 webview 消息都可以附带的信息：目标仓库和请求编号 */
export interface MessageEnvelope {
  /** 仓库标识（仓库根目录）；不传表示当前仓库 */
  repo?: string;
  /** 请求编号；扩展处理完后会回一条带相同编号的 requestDone */
  requestId?: number;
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
  | { type: 'fileHunkSelection'; path: string; selectedCount: number; totalCount: number }
  | { type: 'loadLastCommitMessage'; message: string }
  | { type: 'requestDone'; requestId: number; success: boolean; message?: string };

// Messages from webview to extension
export type WebviewMessage =
  | { type: 'ready' }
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
  | { type: 'commitAndPush'; message: string; amend?: boolean; signoff?: boolean }
  | { type: 'checkout'; ref: string }
  | { type: 'createBranch'; name: string; from?: string }
  | { type: 'deleteBranch'; name: string; force?: boolean; remote?: boolean }
  | { type: 'merge'; branch: string }
  | { type: 'rebase'; branch: string }
  | { type: 'cherryPick'; hash: string }
  | { type: 'revert'; hash: string }
  | { type: 'showResetPicker'; hash: string }
  | { type: 'showCreateBranchInput'; hash: string }
  | { type: 'showCreateBranchInputFrom'; from: string }
  | { type: 'showCreateTagInput'; hash: string }
  | { type: 'push'; remote?: string; branch?: string; force?: boolean }
  | { type: 'pull'; remote?: string; branch?: string }
  | { type: 'fetch'; remote?: string; all?: boolean }
  | { type: 'openMergeForFile'; path: string }
  | { type: 'saveMergeResult'; path: string; content: string }
  | { type: 'markResolved'; path: string }
  | { type: 'hunkSelectionChange'; path: string; selectedCount: number; totalCount: number }
  | { type: 'revertHunk'; path: string; hash: string; isStaged: boolean; hunkPatch: string }
  | { type: 'navigateToChange'; path: string; line: number }
  | { type: 'openInEditor'; path: string }
  | { type: 'openAdjacentFileDiff'; direction: 'prev' | 'next' }
  | { type: 'getLastCommitMessage' }
  | { type: 'openAdjacentFileMerge'; direction: 'prev' | 'next' }
  | { type: 'applyAndContinue'; path: string; content: string }
  | { type: 'closeView' };
