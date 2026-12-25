// 扩展和 webview 共用的类型。只在这里维护一份。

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

/** git status 里的一条记录 */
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

export type ChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflict';

/** 提交面板里的一个改动文件（工作区对比最近一次提交） */
export interface ChangeEntry {
  path: string;
  /** 重命名时的原路径 */
  oldPath?: string;
  kind: ChangeKind;
  /** 勾选状态：all 整个文件都提交，partial 只提交其中一部分代码块，none 不提交 */
  included: 'all' | 'partial' | 'none';
}

/** diff 界面要显示的内容 */
export type DiffContent =
  | { kind: 'text'; original: string; modified: string }
  /** 图片：两侧各是一个 data URI，那一侧没有文件时为 undefined */
  | { kind: 'image'; original?: string; modified?: string }
  | { kind: 'binary' }
  | { kind: 'tooLarge' };

/** diff 里代码块的勾选情况：excluded 是不提交的代码块的标识 */
export interface ChunkSelection {
  state: 'all' | 'partial' | 'none';
  excluded: string[];
}

/** 仓库停在一个没做完的操作上 */
export type OperationKind = 'merge' | 'rebase' | 'cherry-pick' | 'revert';

export interface MergeConflict {
  path: string;
  ours: string;
  base: string;
  theirs: string;
  raw: string; // 带冲突标记（<<<<<<< / ======= / >>>>>>>）的合并文本
}

/** 每条 webview 消息都可以附带的信息：目标仓库和请求编号 */
export interface MessageEnvelope {
  /** 仓库标识（仓库根目录）；不传表示当前仓库 */
  repo?: string;
  /** 请求编号；扩展处理完后会回一条带相同编号的 requestDone */
  requestId?: number;
}

// 扩展 → webview
export type ExtensionMessage =
  | { type: 'loadCommits'; commits: CommitNode[]; totalCount: number }
  | { type: 'loadCommitDetail'; detail: CommitDetail }
  | { type: 'loadChanges'; changes: ChangeEntry[]; operation?: OperationKind; branch?: string }
  | { type: 'loadBranches'; branches: BranchInfo[] }
  | { type: 'loadMergeConflict'; conflict: MergeConflict }
  | { type: 'operationResult'; success: boolean; message: string }
  | { type: 'setLoading'; loading: boolean }
  | { type: 'setActiveBranch'; branch: string }
  | {
      type: 'loadDiff';
      path: string;
      oldPath?: string;
      /** LOCAL、UNTRACKED 或提交 hash */
      source: string;
      originalLabel: string;
      modifiedLabel: string;
      content: DiffContent;
      /** 右侧能否编辑（只有本地改动可以，编辑后写回工作区文件） */
      editable: boolean;
      /** 代码块勾选情况；不传表示这个 diff 不能按块勾选 */
      selection?: ChunkSelection;
    }
  | { type: 'loadLastCommitMessage'; message: string }
  | { type: 'loadMessageHistory'; messages: string[] }
  | { type: 'requestDone'; requestId: number; success: boolean; message?: string };

// webview → 扩展
export type WebviewMessage =
  | { type: 'ready' }
  // 提交面板
  | { type: 'setIncluded'; paths: string[]; included: boolean }
  | { type: 'commitChanges'; message: string; amend?: boolean; signoff?: boolean; push?: boolean }
  | { type: 'showChangeDiff'; path: string }
  | { type: 'openFile'; path: string }
  | { type: 'rollbackChanges'; paths: string[] }
  | { type: 'deleteFiles'; paths: string[] }
  | { type: 'ignoreFiles'; paths: string[] }
  | { type: 'getLastCommitMessage' }
  | { type: 'getMessageHistory' }
  | { type: 'operationAction'; action: 'continue' | 'abort' | 'skip' }
  | { type: 'openMergeForFile'; path: string }
  // 分支
  | { type: 'checkout'; ref: string }
  | { type: 'showCreateBranchInputFrom'; from: string }
  | { type: 'deleteBranch'; name: string; force?: boolean; remote?: boolean }
  | { type: 'merge'; branch: string }
  | { type: 'rebase'; branch: string }
  | { type: 'push'; branch?: string }
  | { type: 'pull'; branch?: string }
  | { type: 'fetch' }
  // Log
  | { type: 'getCommits'; branch?: string; author?: string; search?: string }
  | { type: 'getCommitDetail'; hash: string }
  | { type: 'getFileDiff'; hash: string; path: string }
  | { type: 'cherryPick'; hash: string }
  | { type: 'revert'; hash: string }
  | { type: 'showResetPicker'; hash: string }
  | { type: 'showCreateBranchInput'; hash: string }
  | { type: 'showCreateTagInput'; hash: string }
  // Diff
  | { type: 'writeFile'; path: string; content: string }
  | {
      type: 'setChunkSelection';
      path: string;
      /** 不提交的代码块标识 */
      excluded: string[];
      /** 代码块总数 */
      total: number;
      /** 只应用勾选的代码块后的文件内容，提交时用它 */
      partialContent: string;
      /** 计算时右侧文件的内容；提交时如果文件已经变了，这份选择就作废 */
      basedOn: string;
    }
  | { type: 'openInEditor'; path: string; line?: number }
  | { type: 'openAdjacentFileDiff'; direction: 'prev' | 'next' }
  // 合并编辑器
  | { type: 'saveMergeResult'; path: string; content: string }
  | { type: 'markResolved'; path: string }
  | { type: 'openAdjacentFileMerge'; direction: 'prev' | 'next' }
  | { type: 'applyAndContinue'; path: string; content: string }
  | { type: 'closeView' };
