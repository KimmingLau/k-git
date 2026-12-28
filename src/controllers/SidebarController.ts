import * as fs from 'fs/promises';
import * as path from 'path';
import * as branches from '../git/branches';
import * as changes from '../git/changes';
import * as commit from '../git/commit';
import { orderFiles } from '../git/fileTree';
import { getConflictLabels, getMergeMessage } from '../git/merge';
import * as operation from '../git/operation';
import { Repository } from '../git/RepositoryManager';
import { ChangeEntry, ChunkSelection, ExtensionMessage, WebviewMessage } from '../git/types';
import { t } from '../i18n';
import { Cancelled, Controller } from './Controller';

/** 只提交文件里一部分代码块时记下的选择 */
interface PartialSelection {
  /** 不提交的代码块标识 */
  excluded: string[];
  /** 只应用勾选的代码块后的文件内容 */
  content: string;
  /** 做选择时工作区文件的内容；文件之后又变了，这份选择就不能用了 */
  basedOn: string;
}

/** 一个文件的勾选情况：整个提交，或只提交一部分 */
type Inclusion = 'all' | PartialSelection;

/** 冲突 → 已跟踪的改动 → 未跟踪的文件，和界面上的分组顺序一致 */
const GROUPS: Array<(kind: ChangeEntry['kind']) => boolean> = [
  kind => kind === 'conflict',
  kind => kind !== 'conflict' && kind !== 'untracked',
  kind => kind === 'untracked',
];

const toLf = (text: string) => text.replace(/\r\n/g, '\n');

/** 侧边栏（提交面板 + 分支列表）的控制器 */
export class SidebarController extends Controller {
  /** 每个仓库里勾选了要提交的文件：路径 → 勾选情况 */
  private readonly includedByRepo = new Map<string, Map<string, Inclusion>>();
  private entries: ChangeEntry[] = [];
  /** 上次发给界面的改动列表；只有勾选变了时用它重发，不用再查 git */
  private lastLoaded?: Omit<Extract<ExtensionMessage, { type: 'loadChanges' }>, 'changes'>;
  /** 界面上的改动列表是否按目录分层 */
  private asTree = true;
  private currentFilePath = '';

  async refresh(): Promise<void> {
    const repository = this.app.repos.active;
    if (!repository || !this.connected) return;
    const [changeList, refs, branch] = await Promise.all([
      changes.getChanges(repository.git),
      this.app.refs.load(repository),
      branches.getCurrentBranch(repository.git),
    ]);
    // 已经不在改动列表里的文件，勾选记录也一起清掉
    const included = this.includedOf(repository);
    const existingPaths = new Set(changeList.map(change => change.path));
    for (const includedPath of included.keys()) {
      if (!existingPaths.has(includedPath)) included.delete(includedPath);
    }
    const loaded = changeList.map(change => ({ ...change, included: this.inclusionStateOf(repository, change.path) }));
    this.entries = GROUPS.flatMap(belongs => loaded.filter(entry => belongs(entry.kind)));
    const currentOperation = operation.getOperation(repository);
    // 有冲突文件时带上两边的名字，右键菜单里"接受某一边"要显示
    const conflictLabels = this.entries.some(entry => entry.kind === 'conflict')
      ? await getConflictLabels(repository.git)
      : undefined;
    const mergeMessage = currentOperation === 'merge' ? await getMergeMessage(repository.gitDir) : undefined;
    this.lastLoaded = { type: 'loadChanges', operation: currentOperation, branch, conflictLabels, mergeMessage };
    this.send({ ...this.lastLoaded, changes: this.entries });
    this.send({ type: 'loadRefs', ...refs });
    this.sendLogBranch();
    this.sendLogInWindow();
    this.sendRepositories();
  }

  /** 勾选变了但文件没变：更新勾选状态并立即发给提交面板。不执行 git，点击后才能马上有反应 */
  private sendInclusion(repository: Repository): void {
    this.entries = this.entries.map(entry => ({ ...entry, included: this.inclusionStateOf(repository, entry.path) }));
    if (this.lastLoaded) this.send({ ...this.lastLoaded, changes: this.entries });
  }

  private inclusionStateOf(repository: Repository, filePath: string): ChangeEntry['included'] {
    const inclusion = this.includedOf(repository).get(filePath);
    if (!inclusion) return 'none';
    return inclusion === 'all' ? 'all' : 'partial';
  }

  /** 告诉分支区 Git Log 正在看哪个分支，好把它显示成选中 */
  sendLogBranch(): void {
    this.send({ type: 'setLogBranch', branch: this.app.log.shownBranch });
  }

  /** 告诉侧边栏 Git Log 是否在独立窗口里：在的话分支区跟过去了，这里不再显示 */
  sendLogInWindow(): void {
    this.send({ type: 'setLogInWindow', inWindow: this.app.log.inWindow });
  }

  /** 把提交说明框的内容换成这段文字（例如撤销提交后把它的说明放回去） */
  setCommitMessage(message: string): void {
    this.send({ type: 'setCommitMessage', message });
  }

  protected async handle(message: WebviewMessage, repository: Repository): Promise<void> {
    const { git } = repository;
    const { host } = this.app;
    switch (message.type) {
      // ── 提交面板 ─────────────────────────────────────────
      case 'setIncluded': {
        const included = this.includedOf(repository);
        for (const filePath of message.paths) {
          if (message.included) included.set(filePath, 'all');
          else included.delete(filePath);
        }
        // diff 里的代码块勾选框要跟着变
        this.sendInclusion(repository);
        this.app.diff.sendSelection();
        return;
      }
      case 'setChangeLayout':
        this.asTree = message.asTree;
        return;
      case 'commitChanges':
        await this.commit(repository, message);
        break;
      case 'showChangeDiff':
        await this.openEntry(repository, message.path);
        return;
      case 'openFile':
        await host.openFile(path.join(repository.root, message.path));
        return;
      case 'rollbackChanges': {
        const targets = this.entriesOf(message.paths).filter(entry => entry.kind !== 'untracked');
        if (targets.length === 0) return;
        const question = targets.length === 1
          ? t('Roll back changes to {0}? This cannot be undone.', targets[0].path)
          : t('Roll back changes to {0} files? This cannot be undone.', targets.length);
        if (!await host.confirm(question, t('Roll Back'))) return;
        await changes.rollbackChanges(git, targets);
        break;
      }
      case 'deleteFiles': {
        const question = message.paths.length === 1
          ? t('Delete {0} from disk?', message.paths[0])
          : t('Delete {0} files from disk?', message.paths.length);
        if (!await host.confirm(question, t('Delete'))) return;
        await changes.deleteFiles(git, message.paths);
        break;
      }
      case 'ignoreFiles':
        await changes.ignoreFiles(git, message.paths);
        break;
      case 'getLastCommitMessage':
        this.send({ type: 'loadLastCommitMessage', message: await commit.getLastCommitMessage(git) });
        return;
      case 'getMessageHistory':
        this.send({ type: 'loadMessageHistory', messages: await commit.getMessageHistory(git) });
        return;
      case 'operationAction':
        await this.runOperationAction(repository, message.action);
        break;
      case 'openMergeForFile':
        await this.openEntry(repository, message.path);
        return;
      case 'resolveConflicts':
        await this.app.merge.resolveWithSide(repository, message.paths, message.side);
        return;

      // ── 分支、tag、stash、远程 ───────────────────────────
      // 这些操作即使失败（例如合并出了冲突）也可能已经改了仓库，所以无论成败都刷新
      case 'branchAction':
        await this.refreshAfter(() => this.app.refs.branch(repository, message.action, message.name, message.remote));
        return;
      case 'tagAction':
        await this.refreshAfter(() => this.app.refs.tag(repository, message.action, message.name));
        return;
      case 'stashAction':
        await this.refreshAfter(() => this.app.refs.stash(repository, message.action, message.ref));
        return;
      case 'repoAction':
        await this.refreshAfter(() => this.app.refs.repo(repository, message.action));
        return;
      default:
        return;
    }
    await this.app.refreshAll();
  }

  private async refreshAfter(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } finally {
      await this.app.refreshAll();
    }
  }

  /** diff 界面里勾选或取消了代码块：记下这个文件只提交哪一部分 */
  setChunkSelection(
    repository: Repository,
    selection: Extract<WebviewMessage, { type: 'setChunkSelection' }>,
  ): void {
    const included = this.includedOf(repository);
    if (selection.excluded.length === 0) {
      included.set(selection.path, 'all');
    } else if (selection.excluded.length >= selection.total) {
      included.delete(selection.path);
    } else {
      included.set(selection.path, { excluded: selection.excluded, content: selection.partialContent, basedOn: selection.basedOn });
    }
    this.sendInclusion(repository);
  }

  /** 一个文件在 diff 里的代码块勾选情况；这个文件不能按块勾选时返回 undefined */
  chunkSelectionOf(repository: Repository, filePath: string): ChunkSelection | undefined {
    const entry = this.entries.find(candidate => candidate.path === filePath);
    // 冲突和删除的文件只能整个处理；合并等操作进行中时不能只提交一部分
    if (!entry || entry.kind === 'conflict' || entry.kind === 'deleted' || operation.getOperation(repository)) return undefined;
    const inclusion = this.includedOf(repository).get(filePath);
    if (!inclusion) return { state: 'none', excluded: [] };
    return inclusion === 'all' ? { state: 'all', excluded: [] } : { state: 'partial', excluded: inclusion.excluded };
  }

  /** 提交勾选的文件；合并进行中时提交全部结果。push 为 true 时提交后接着推送 */
  private async commit(
    repository: Repository,
    message: Extract<WebviewMessage, { type: 'commitChanges' }>,
  ): Promise<void> {
    const { git } = repository;
    const { host } = this.app;
    const options = { amend: message.amend, signoff: message.signoff };
    // 提交说明的写法不合规范时先提醒，由用户决定要不要照样提交
    const subjectLimit = host.setting('commitMessage.subjectLimit', 72);
    const problems = commit.findMessageProblems(message.message, subjectLimit, host.setting('commitMessage.blankLineAfterSubject', true));
    if (problems.length > 0) {
      const explanations = problems.map(problem => (problem === 'subjectTooLong'
        ? t('The first line is longer than {0} characters.', subjectLimit)
        : t('There is no blank line between the first line and the rest.')));
      if (!await host.confirm([...explanations, t('Commit anyway?')].join(' '), t('Commit Anyway'))) throw new Cancelled();
    }
    try {
      if (operation.getOperation(repository) === 'merge') {
        await commit.commitAll(git, message.message, options);
      } else {
        const selected = this.entries.filter(entry => entry.included !== 'none');
        if (selected.length === 0 && !message.amend) throw new Error(t('Select the files to commit first'));
        const paths = await Promise.all(selected.map(entry => this.toCommitPath(repository, entry)));
        await commit.commitChanges(git, message.message, paths, options);
      }
      this.includedOf(repository).clear();
      host.info(message.amend ? t('Commit amended') : t('Committed'));
      // "提交并推送"：提交完接着走推送流程（会先让用户确认推什么）
      if (message.push) await this.app.refs.push(repository);
    } finally {
      // 提交成功但推送失败时，界面也要反映出已经提交了
      await this.app.refreshAll();
    }
  }

  async runOperationAction(repository: Repository, action: 'continue' | 'abort' | 'skip'): Promise<void> {
    const current = operation.getOperation(repository);
    if (!current) return;
    const { git } = repository;
    const { host } = this.app;
    try {
      if (action === 'continue') {
        await operation.continueOperation(git, current);
      } else if (action === 'skip' && current !== 'merge') {
        await operation.skipOperation(git, current);
      } else if (action === 'abort') {
        if (!await host.confirm(t('Abort the {0} in progress? Changes made during it will be lost.', current), t('Abort'))) return;
        await operation.abortOperation(git, current);
      }
    } finally {
      // 继续或跳过后可能停在下一个冲突上，无论成败都刷新
      await this.app.refreshAll();
    }
  }

  /** 把一个勾选的文件转成提交用的条目；只提交一部分时带上要提交的内容 */
  private async toCommitPath(repository: Repository, entry: ChangeEntry): Promise<commit.CommitPath> {
    const inclusion = this.includedOf(repository).get(entry.path);
    if (!inclusion || inclusion === 'all') return { path: entry.path, oldPath: entry.oldPath };
    const onDisk = await fs.readFile(path.join(repository.root, entry.path), 'utf8');
    if (toLf(onDisk) !== toLf(inclusion.basedOn)) {
      throw new Error(t('{0} changed after you chose which parts to commit. Open its diff to review the selection, then commit again.', entry.path));
    }
    // 界面里的内容统一用 LF；文件本身是 CRLF 的话要转回去
    const content = onDisk.includes('\r\n') ? toLf(inclusion.content).replace(/\n/g, '\r\n') : inclusion.content;
    return { path: entry.path, oldPath: entry.oldPath, content };
  }

  private includedOf(repository: Repository): Map<string, Inclusion> {
    let included = this.includedByRepo.get(repository.id);
    if (!included) {
      included = new Map();
      this.includedByRepo.set(repository.id, included);
    }
    return included;
  }

  private entriesOf(paths: string[]): ChangeEntry[] {
    const wanted = new Set(paths);
    return this.entries.filter(entry => wanted.has(entry.path));
  }

  /** 打开一个改动文件：冲突文件用合并编辑器，其他用 diff */
  private async openEntry(repository: Repository, filePath: string): Promise<void> {
    const entry = this.entries.find(candidate => candidate.path === filePath);
    if (!entry) return;
    this.currentFilePath = filePath;
    const navigate = (direction: 'prev' | 'next') => this.navigate(repository, direction);
    if (entry.kind === 'conflict') {
      this.app.host.closeView('diff');
      await this.app.merge.show(repository, filePath, navigate);
    } else {
      this.app.host.closeView('merge');
      await this.app.diff.show(repository, entry.kind === 'untracked' ? 'UNTRACKED' : 'LOCAL', filePath, navigate, entry.oldPath);
    }
  }

  /** 按界面上显示的顺序，跳到列表里的上一个或下一个文件 */
  private async navigate(repository: Repository, direction: 'prev' | 'next'): Promise<void> {
    const ordered = GROUPS.flatMap(belongs => orderFiles(this.entries.filter(entry => belongs(entry.kind)), this.asTree));
    const position = ordered.findIndex(entry => entry.path === this.currentFilePath);
    const next = ordered[position + (direction === 'next' ? 1 : -1)];
    if (!next) return;
    this.send({ type: 'selectFile', path: next.path });
    await this.openEntry(repository, next.path);
  }
}
