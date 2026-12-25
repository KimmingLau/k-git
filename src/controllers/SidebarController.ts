import * as fs from 'fs/promises';
import * as path from 'path';
import * as branches from '../git/branches';
import * as changes from '../git/changes';
import * as commit from '../git/commit';
import * as operation from '../git/operation';
import * as remote from '../git/remote';
import { Repository } from '../git/RepositoryManager';
import { ChangeEntry, ChunkSelection, OperationKind, WebviewMessage } from '../git/types';
import { t } from '../i18n';
import { Controller } from './Controller';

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

const toLf = (text: string) => text.replace(/\r\n/g, '\n');

/** 侧边栏（提交面板 + 分支列表）的控制器 */
export class SidebarController extends Controller {
  /** 每个仓库里勾选了要提交的文件：路径 → 勾选情况 */
  private readonly includedByRepo = new Map<string, Map<string, Inclusion>>();
  private entries: ChangeEntry[] = [];
  private currentOperation?: OperationKind;
  private currentFilePath = '';

  async refresh(): Promise<void> {
    const repository = this.app.repos.active;
    if (!repository || !this.connected) return;
    const [changeList, branchList, branch] = await Promise.all([
      changes.getChanges(repository.git),
      branches.getBranches(repository.git),
      branches.getCurrentBranch(repository.git),
    ]);
    // 已经不在改动列表里的文件，勾选记录也一起清掉
    const included = this.includedOf(repository);
    const existingPaths = new Set(changeList.map(change => change.path));
    for (const includedPath of included.keys()) {
      if (!existingPaths.has(includedPath)) included.delete(includedPath);
    }
    const stateOf = (filePath: string): ChangeEntry['included'] => {
      const inclusion = included.get(filePath);
      if (!inclusion) return 'none';
      return inclusion === 'all' ? 'all' : 'partial';
    };
    // 顺序和界面一致：冲突 → 已跟踪的改动 → 未跟踪的文件
    const groupOrder = (kind: ChangeEntry['kind']) => kind === 'conflict' ? 0 : kind === 'untracked' ? 2 : 1;
    this.entries = changeList
      .map(change => ({ ...change, included: stateOf(change.path) }))
      .sort((left, right) => groupOrder(left.kind) - groupOrder(right.kind));
    this.currentOperation = operation.getOperation(repository);
    this.send({ type: 'loadChanges', changes: this.entries, operation: this.currentOperation, branch });
    this.send({ type: 'loadBranches', branches: branchList });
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
        await Promise.all([this.refresh(), this.app.diff.refresh()]);
        return;
      }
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

      // ── 分支 ─────────────────────────────────────────────
      case 'checkout':
        await branches.checkout(git, message.ref);
        host.info(t('Checked out {0}', message.ref));
        break;
      case 'showCreateBranchInputFrom': {
        const name = (await host.input({
          title: t('New branch from {0}', message.from),
          prompt: t('Branch name'),
          placeholder: 'branch-name',
        }))?.trim();
        if (!name) return;
        await branches.createBranch(git, name, message.from);
        host.info(t('Created and checked out branch {0}', name));
        break;
      }
      case 'deleteBranch': {
        const question = message.force
          ? t('Force delete branch "{0}"? Unmerged commits will be lost.', message.name)
          : t('Delete branch "{0}"?', message.name);
        if (!await host.confirm(question, t('Delete'))) return;
        if (message.remote) {
          await host.withProgress(t('Deleting remote branch…'), () => branches.deleteRemoteBranch(git, message.name));
        } else {
          await branches.deleteBranch(git, message.name, message.force);
        }
        host.info(t('Deleted {0}', message.name));
        break;
      }
      case 'merge':
        if (!await host.confirm(t('Merge "{0}" into the current branch?', message.branch), t('Merge'))) return;
        await branches.merge(git, message.branch);
        host.info(t('Merged {0}', message.branch));
        break;
      case 'rebase':
        if (!await host.confirm(t('Rebase the current branch onto "{0}"?', message.branch), t('Rebase'))) return;
        await branches.rebase(git, message.branch);
        host.info(t('Rebased onto {0}', message.branch));
        break;
      case 'push':
        await host.withProgress(t('Pushing…'), () => remote.push(git, { branch: message.branch }));
        host.info(t('Pushed'));
        break;
      case 'pull': {
        const current = await branches.getCurrentBranch(git);
        const isCurrent = !message.branch || message.branch === current;
        await host.withProgress(t('Pulling…'), async () => {
          if (isCurrent) await remote.pull(git);
          else await remote.updateBranch(git, message.branch as string);
        });
        host.info(t('Pulled'));
        break;
      }
      case 'fetch':
        await host.withProgress(t('Fetching…'), () => remote.fetch(git));
        host.info(t('Fetched'));
        break;
      case 'getCommits':
        await this.app.log.showBranch(message.branch);
        return;
      default:
        return;
    }
    await this.app.refreshAll();
  }

  /** diff 界面里勾选或取消了代码块：记下这个文件只提交哪一部分 */
  async setChunkSelection(
    repository: Repository,
    selection: Extract<WebviewMessage, { type: 'setChunkSelection' }>,
  ): Promise<void> {
    const included = this.includedOf(repository);
    if (selection.excluded.length === 0) {
      included.set(selection.path, 'all');
    } else if (selection.excluded.length >= selection.total) {
      included.delete(selection.path);
    } else {
      included.set(selection.path, { excluded: selection.excluded, content: selection.partialContent, basedOn: selection.basedOn });
    }
    await this.refresh();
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
      if (message.push) {
        const result = await host.withProgress(t('Pushing…'), () => remote.push(git));
        host.info(result.setUpstream
          ? t('Committed and pushed; now tracking {0}/{1}', result.remote, result.branch)
          : t('Committed and pushed'));
      } else {
        host.info(message.amend ? t('Commit amended') : t('Committed'));
      }
    } finally {
      // 提交成功但推送失败时，界面也要反映出已经提交了
      await this.app.refreshAll();
    }
  }

  private async runOperationAction(repository: Repository, action: 'continue' | 'abort' | 'skip'): Promise<void> {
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

  /** 跳到列表里的上一个或下一个文件 */
  private async navigate(repository: Repository, direction: 'prev' | 'next'): Promise<void> {
    const position = this.entries.findIndex(entry => entry.path === this.currentFilePath);
    const next = this.entries[position + (direction === 'next' ? 1 : -1)];
    if (next) await this.openEntry(repository, next.path);
  }
}
