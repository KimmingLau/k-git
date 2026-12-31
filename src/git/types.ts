// 扩展和 webview 共用的类型。只在这里维护一份。

/** 提交上挂的一个引用：分支、远程分支、tag，或没有指向分支的 HEAD */
export interface RefLabel {
  name: string;
  kind: 'branch' | 'remote' | 'tag' | 'head';
  /** 是不是当前所在的位置（HEAD 指向它） */
  current: boolean;
}

export interface CommitNode {
  hash: string;
  shortHash: string;
  subject: string;
  author: string;
  authorEmail: string;
  /** 提交时间，Unix 秒 */
  timestamp: number;
  parents: string[];
  refs: RefLabel[];
  isHead: boolean;
  // ── 图布局 ──
  /** 在第几列 */
  lane: number;
  /** 所在分支线的颜色编号 */
  laneColor: number;
  /** 这个提交是不是一条线的起点（分支头）：是的话它上方没有线 */
  startsLane: boolean;
  mergeLines: MergeLine[];
  /** 从这一行穿过的其他线 */
  passThrough: Array<{ lane: number; color: number }>;
}

/** 还没有计算图布局的提交 */
export type RawCommit = Omit<CommitNode, 'lane' | 'laneColor' | 'startsLane' | 'mergeLines' | 'passThrough'>;

/**
 * 提交所在行里的一条斜线。
 * merge：从这个提交连向它的另一个父提交所在的列（向下）；
 * fork：另一列的线在这个提交处汇合进来（从上方）。
 */
export interface MergeLine {
  fromLane: number;
  toLane: number;
  type: 'merge' | 'fork';
  color: number;
}

export interface CommitDetail {
  hash: string;
  subject: string;
  body: string;
  author: string;
  authorEmail: string;
  /** 提交时间，Unix 秒 */
  timestamp: number;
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
  /** 分支被别的 worktree 占用时，那个 worktree 的目录。git 不允许在这里再切换到这个分支 */
  worktreePath?: string;
}

export interface TagInfo {
  name: string;
  hash: string;
  subject: string;
}

/** 一条 stash 记录 */
export interface StashInfo {
  /** 引用它的写法，例如 stash@{0} */
  ref: string;
  hash: string;
  message: string;
  /** 创建时间，Unix 秒 */
  timestamp: number;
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
  /** onlySide：文件只存在于这一边（新增的只有 modified，删除的只有 original）；两边都有时不传 */
  | { kind: 'text'; original: string; modified: string; onlySide?: 'original' | 'modified' }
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

/** 一个冲突文件的三个版本。文本的换行统一成 \n；某一边没有这个文件时内容是空字符串 */
export interface MergeConflict {
  path: string;
  /** 两边分叉前的共同版本 */
  base: string;
  /** 当前所在这一边的版本 */
  ours: string;
  /** 被合并进来那一边的版本 */
  theirs: string;
  /** 两边的名字，例如分支名，显示在界面上 */
  oursLabel: string;
  theirsLabel: string;
  /** 这一边把文件删了 */
  oursDeleted: boolean;
  theirsDeleted: boolean;
  /** 二进制文件或不是 UTF-8 编码，不能逐行合并，只能整个文件选一边 */
  unsupported: boolean;
}

/** 改写历史时对一个提交做什么：原样保留、改说明、并入前一个提交（保留说明 / 丢掉说明）、删除 */
export type RebaseAction = 'pick' | 'reword' | 'squash' | 'fixup' | 'drop';

/** 改写历史的一步。步骤列表按从旧到新排列 */
export interface RebaseStep {
  hash: string;
  action: RebaseAction;
  /** 新的提交说明：reword 时使用；squash 时可选，不填就用这个提交原来的说明 */
  message?: string;
}

/** 可以被改写的一个提交 */
export interface RebaseCommit {
  hash: string;
  /** 提交说明的第一行 */
  subject: string;
  /** 完整的提交说明 */
  message: string;
  author: string;
  /** 提交时间，Unix 秒 */
  timestamp: number;
  isMerge: boolean;
  /** 已经在某个远程分支里（改写它之后需要强制推送） */
  pushed: boolean;
}

/** Log 右键菜单里改写历史的操作 */
export type HistoryAction = 'undoCommit' | 'reword' | 'fixup' | 'squashInto' | 'drop' | 'squash' | 'interactiveRebase';

/** 对一个分支能做的操作 */
export type BranchAction =
  | 'checkout' | 'newBranch' | 'rename' | 'delete'
  | 'merge' | 'rebase' | 'checkoutAndRebase'
  | 'compare' | 'diffWithWorkingTree'
  | 'push' | 'update' | 'showLog' | 'toggleFavorite';

/** Git Log 的过滤条件，都不填表示看全部 */
export interface LogFilters {
  branch?: string;
  author?: string;
  /** 提交说明里的文字，或提交 hash */
  search?: string;
  /** 只看这个时间之后的，例如 "7 days ago" */
  since?: string;
  /** 只看改过这个文件或目录的 */
  path?: string;
  /** 配合 path 使用：只看改过文件里这几行的（行号从 1 开始，两头都包含） */
  lines?: { start: number; end: number };
}

/** 文件里一行代码的来历：最后是哪个提交改的 */
export interface BlameLine {
  /** 还没提交的行是 undefined */
  hash?: string;
  author: string;
  /** 提交时间，Unix 秒 */
  timestamp: number;
  /** 提交说明的第一行 */
  summary: string;
  /** 这个提交之前的那个版本，以及文件当时的路径（文件可能改过名） */
  previous?: { hash: string; path: string };
}

/** 工作区里的一个仓库，显示在切换仓库的菜单里 */
export interface RepositoryInfo {
  /** 仓库标识（仓库根目录） */
  id: string;
  name: string;
}

/** 打开 diff 后停在哪一处改动 */
export type DiffLanding = 'first' | 'last';

/** 每条 webview 消息都可以附带的信息：目标仓库和请求编号 */
export interface MessageEnvelope {
  /** 仓库标识（仓库根目录）；不传表示当前仓库 */
  repo?: string;
  /** 请求编号；扩展处理完后会回一条带相同编号的 requestDone */
  requestId?: number;
}

/** 界面风格：rounded 圆润（默认，小圆角、更紧凑），capsule 胶囊（更圆更松） */
export type UiStyle = 'rounded' | 'capsule';

/**
 * Git Log 页面显示在哪里：
 * panel 底部面板；window 独立窗口（带分支区）；moved 日志已移到独立窗口，底部面板只显示提示。
 */
export type LogPlace = 'panel' | 'window' | 'moved';

// 扩展 → webview
export type ExtensionMessage =
  | {
      type: 'loadCommits';
      commits: CommitNode[];
      hasMore: boolean;
      filters: LogFilters;
      userName?: string;
      /** 时间怎么显示：absolute 具体日期，relative "3 天前"这种 */
      dateFormat?: 'absolute' | 'relative';
    }
  | { type: 'loadCommitDetail'; detail: CommitDetail }
  /** 某个提交和工作区之间有差异的文件 */
  | { type: 'loadComparison'; hash: string; files: ChangedFile[] }
  /** 让页面把一段文字写进剪贴板，并显示一句提示 */
  | { type: 'copyText'; text: string; message: string }
  | {
      type: 'loadChanges';
      changes: ChangeEntry[];
      operation?: OperationKind;
      branch?: string;
      /** 有冲突文件时，冲突两边的名字 */
      conflictLabels?: { ours: string; theirs: string };
      /** 合并进行中时，git 准备好的合并提交说明，用来预填提交说明框 */
      mergeMessage?: string;
    }
  /** 在 diff 或合并编辑器里切换了文件：列表里的选中项跟着变 */
  | { type: 'selectFile'; path: string }
  | { type: 'loadBranches'; branches: BranchInfo[] }
  /** 分支区的内容：分支、tag、stash，以及收藏的分支名。发给侧边栏；Git Log 在独立窗口里时也发给它 */
  | { type: 'loadRefs'; branches: BranchInfo[]; tags: TagInfo[]; stashes: StashInfo[]; favorites: string[] }
  /** Git Log 正在看哪个分支或 tag 的历史，分支区把它显示成选中；没有只看某个分支时不传 */
  | { type: 'setLogBranch'; branch?: string }
  /** Git Log 是否在独立窗口里；在的话分支区跟着过去，侧边栏只留提交面板 */
  | { type: 'setLogInWindow'; inWindow: boolean }
  /** 工作区里有哪些仓库，当前是哪个 */
  | { type: 'loadRepositories'; repositories: RepositoryInfo[]; active?: string }
  | { type: 'loadMergeConflict'; conflict: MergeConflict }
  /** 交互式 Rebase 编辑界面要显示的内容：可改写的提交和初始步骤，都按从旧到新排列 */
  | { type: 'loadRebasePlan'; commits: RebaseCommit[]; steps: RebaseStep[]; branch?: string }
  /** 把提交说明框的内容换成这段文字 */
  | { type: 'setCommitMessage'; message: string }
  | { type: 'operationResult'; success: boolean; message: string }
  | { type: 'setLoading'; loading: boolean }
  /** 用户改了界面风格设置，页面立刻换过去 */
  | { type: 'setUiStyle'; style: UiStyle }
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
      /** 从相邻文件切过来时，停在第一处还是最后一处改动；普通刷新不带 */
      landing?: DiffLanding;
    }
  /** 只有代码块勾选情况变了，文件内容没变 */
  | { type: 'loadChunkSelection'; path: string; selection?: ChunkSelection }
  | { type: 'loadLastCommitMessage'; message: string }
  | { type: 'loadMessageHistory'; messages: string[] }
  | { type: 'requestDone'; requestId: number; success: boolean; message?: string };

// webview → 扩展
export type WebviewMessage =
  | { type: 'ready' }
  // 提交面板
  | { type: 'setIncluded'; paths: string[]; included: boolean }
  /** 改动列表按目录分层还是平铺，决定"下一个文件"是哪个 */
  | { type: 'setChangeLayout'; asTree: boolean }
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
  /** 冲突文件整个用某一边的版本 */
  | { type: 'resolveConflicts'; paths: string[]; side: 'ours' | 'theirs' }
  // 分支、tag、stash、远程
  | { type: 'branchAction'; action: BranchAction; name: string; remote: boolean }
  | { type: 'tagAction'; action: 'checkout' | 'delete' | 'push' | 'deleteRemote'; name: string }
  | { type: 'stashAction'; action: 'apply' | 'pop' | 'drop' | 'view' | 'branch'; ref: string }
  | { type: 'repoAction'; action: 'fetch' | 'pull' | 'push' | 'update' | 'stash' }
  // Log
  | { type: 'checkout'; ref: string }
  | ({ type: 'getCommits' } & LogFilters)
  | { type: 'loadMoreCommits' }
  /** 关掉独立窗口，把 Git Log 移回底部面板 */
  | { type: 'closeLogWindow' }
  | { type: 'getCommitDetail'; hash: string }
  /** hash 可以是提交 hash，或 COMPARE:<hash> 表示该提交和工作区对比 */
  | { type: 'getFileDiff'; hash: string; path: string }
  | { type: 'compareWithLocal'; hash: string }
  | { type: 'copyPatch'; hash: string }
  /** 要 cherry-pick 的提交，按从旧到新的顺序 */
  | { type: 'cherryPick'; hashes: string[] }
  | { type: 'revert'; hash: string }
  | { type: 'historyAction'; action: HistoryAction; hashes: string[] }
  /** 把当前仓库换成另一个 */
  | { type: 'selectRepository'; id: string }
  /** 在交互式 Rebase 编辑界面里点了"开始" */
  | { type: 'startRebase'; steps: RebaseStep[] }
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
  | { type: 'openAdjacentFileDiff'; direction: 'prev' | 'next'; landing?: DiffLanding }
  // 合并编辑器
  | { type: 'openAdjacentFileMerge'; direction: 'prev' | 'next' }
  /** 保存合并结果并标记为已解决；unresolved 是界面上还没处理的冲突数 */
  | { type: 'applyAndContinue'; path: string; content: string; unresolved?: number }
  | { type: 'closeView' };
