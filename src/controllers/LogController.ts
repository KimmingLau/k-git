import * as fs from 'fs';
import * as path from 'path';
import * as branches from '../git/branches';
import * as commit from '../git/commit';
import { COMPARE_PREFIX } from '../git/diffContent';
import { orderFiles } from '../git/fileTree';
import { GraphLayout } from '../git/GraphLayout';
import { getChangedFiles, getCommitDetail, getLog, getPatch, getUserName } from '../git/log';
import { Repository } from '../git/RepositoryManager';
import { ChangedFile, LogFilters, WebviewMessage } from '../git/types';
import { t } from '../i18n';
import { Controller } from './Controller';

/** Git Log 面板的控制器 */
export class LogController extends Controller {
  private filters: LogFilters = {};
  /** 当前一共加载多少个提交；滚动到底时再加一页 */
  private limit = 0;
  /** 详情面板里正在显示的文件列表，用于在 diff 里切换上一个/下一个文件 */
  private shownFiles: { source: string; files: ChangedFile[] } = { source: '', files: [] };
  private currentFilePath = '';
  private isInWindow = false;

  /** Git Log 是否在独立窗口里 */
  get inWindow(): boolean {
    return this.isInWindow;
  }

  /** Git Log 移到了独立窗口，或回到了底部面板 */
  setInWindow(inWindow: boolean): void {
    this.isInWindow = inWindow;
    this.app.sidebar.sendLogInWindow();
  }

  /** 正在只看哪个分支或 tag 的提交；没有按分支过滤时是 undefined */
  get shownBranch(): string | undefined {
    return this.filters.branch;
  }

  /** 显示 Log 面板并只看某个分支的提交 */
  async showBranch(branch?: string): Promise<void> {
    this.filters = { branch };
    this.limit = 0;
    await this.app.host.revealView('log');
    await this.refresh();
  }

  /** 显示 Log 面板并定位到某个提交（按提交号搜索） */
  async showSearch(hash: string): Promise<void> {
    this.filters = { search: hash };
    this.limit = 0;
    await this.app.host.revealView('log');
    await this.refresh();
  }

  /** 显示 Log 面板并只看改过某个文件（或文件里某几行）的提交 */
  async showFileHistory(filePath: string, lines?: LogFilters['lines']): Promise<void> {
    this.filters = { path: filePath, lines };
    this.limit = 0;
    await this.app.host.revealView('log');
    await this.refresh();
  }

  /** 显示 Log 面板，在详情里列出某个版本（提交、分支或 tag）和工作区之间有差异的文件 */
  async showComparison(repository: Repository, ref: string): Promise<void> {
    await this.app.host.revealView('log');
    const files = await getChangedFiles(repository.git, ref);
    this.shownFiles = { source: `${COMPARE_PREFIX}${ref}`, files };
    this.send({ type: 'loadComparison', hash: ref, files });
  }

  async refresh(): Promise<void> {
    const repository = this.app.repos.active;
    if (!repository || !this.connected) return;
    const { host } = this.app;
    const pageSize = host.setting('maxLogEntries', 1000);
    if (this.limit === 0) this.limit = pageSize;
    this.app.sidebar.sendLogBranch();
    this.send({ type: 'setLoading', loading: true });
    try {
      const [{ commits, hasMore }, branchList, userName, refs] = await Promise.all([
        getLog(repository.git, {
          ...this.filters,
          // 看单个文件的历史时跟着重命名往前追；目录不行
          follow: this.filters.path !== undefined && !isDirectory(path.join(repository.root, this.filters.path)),
          maxCount: this.limit,
          allBranches: host.setting('showAllBranches', true),
        }),
        branches.getBranches(repository.git),
        getUserName(repository.git),
        // 独立窗口里带着分支区，要多读 tag、stash 和收藏
        this.isInWindow ? this.app.refs.load(repository) : undefined,
      ]);
      this.sendRepositories();
      if (refs) this.send({ type: 'loadRefs', ...refs });
      this.send({ type: 'loadBranches', branches: branchList });
      this.send({
        type: 'loadCommits', commits: GraphLayout.assignLanes(commits), hasMore, filters: this.filters, userName,
        dateFormat: host.setting<'absolute' | 'relative'>('dateFormat', 'absolute'),
      });
    } finally {
      this.send({ type: 'setLoading', loading: false });
    }
  }

  protected async handle(message: WebviewMessage, repository: Repository): Promise<void> {
    const { git } = repository;
    const { host } = this.app;
    switch (message.type) {
      case 'getCommits':
        this.filters = {
          branch: message.branch, author: message.author, search: message.search, since: message.since,
          path: message.path, lines: message.lines,
        };
        this.limit = 0;
        await this.refresh();
        return;
      case 'loadMoreCommits':
        this.limit += host.setting('maxLogEntries', 1000);
        await this.refresh();
        return;
      case 'closeLogWindow':
        host.closeView('log');
        await host.revealView('log');
        return;
      // 独立窗口里的分支区：操作和侧边栏里的完全一样，交给它处理
      case 'branchAction':
      case 'tagAction':
      case 'stashAction':
      case 'repoAction':
        await this.app.sidebar.receive(message);
        return;
      case 'getCommitDetail': {
        const detail = await getCommitDetail(git, message.hash);
        this.shownFiles = { source: detail.hash, files: detail.files };
        this.send({ type: 'loadCommitDetail', detail });
        return;
      }
      case 'compareWithLocal':
        await this.showComparison(repository, message.hash);
        return;
      case 'getFileDiff':
        await this.openDiff(repository, message.hash, message.path);
        return;
      case 'copyPatch':
        this.send({ type: 'copyText', text: await getPatch(git, message.hash), message: t('Patch copied to clipboard') });
        return;

      case 'checkout':
        await branches.checkout(git, message.ref);
        host.info(t('Checked out {0}', shortRef(message.ref)));
        break;
      case 'cherryPick':
        await commit.cherryPick(git, message.hashes);
        host.info(message.hashes.length === 1
          ? t('Cherry-picked {0}', shortRef(message.hashes[0]))
          : t('Cherry-picked {0} commits', message.hashes.length));
        break;
      case 'revert':
        await commit.revert(git, message.hash);
        host.info(t('Reverted {0}; the result is staged, not committed', shortRef(message.hash)));
        break;
      case 'historyAction':
        // 这些操作自己负责提示和刷新
        await this.app.rebase.run(repository, message.action, message.hashes);
        return;
      case 'showResetPicker': {
        const mode = await host.pick<commit.ResetMode>(t('Reset current branch to {0}', shortRef(message.hash)), [
          { id: 'mixed', label: 'mixed', description: t('Keep working tree changes, clear the index (default)') },
          { id: 'soft', label: 'soft', description: t('Keep working tree and index changes') },
          { id: 'hard', label: 'hard', description: t('Discard all changes. This cannot be undone') },
          { id: 'keep', label: 'keep', description: t('Keep working tree changes, abort if they conflict') },
        ]);
        if (!mode) return;
        await commit.resetToCommit(git, message.hash, mode);
        host.info(t('Reset ({0}) to {1}', mode, shortRef(message.hash)));
        break;
      }
      case 'showCreateBranchInput': {
        const name = (await host.input({
          title: t('New branch from {0}', shortRef(message.hash)),
          prompt: t('Branch name'),
          placeholder: 'branch-name',
        }))?.trim();
        if (!name) return;
        await branches.createBranch(git, name, message.hash);
        host.info(t('Created and checked out branch {0}', name));
        break;
      }
      case 'showCreateTagInput': {
        const name = (await host.input({
          title: t('New tag on {0}', shortRef(message.hash)),
          prompt: t('Tag name'),
          placeholder: 'v1.0.0',
        }))?.trim();
        if (!name) return;
        const tagMessage = await host.input({ title: t('New tag on {0}', shortRef(message.hash)), prompt: t('Message (optional)') });
        if (tagMessage === undefined) return;
        await branches.createTag(git, name, message.hash, tagMessage.trim() || undefined);
        host.info(t('Created tag {0}', name));
        break;
      }
      default:
        return;
    }
    await this.app.refreshAll();
  }

  private async openDiff(repository: Repository, source: string, filePath: string): Promise<void> {
    this.currentFilePath = filePath;
    const oldPath = this.shownFiles.files.find(file => file.path === filePath)?.oldPath;
    // 日志在另一个屏幕时，焦点留在那边，可以接着切换文件
    await this.app.diff.show(repository, source, filePath, direction => this.navigate(repository, direction), oldPath, this.isInWindow);
  }

  /** 在详情面板列出的文件之间切换上一个或下一个 */
  private async navigate(repository: Repository, direction: 'prev' | 'next'): Promise<void> {
    const { source } = this.shownFiles;
    // 详情面板总是按目录分层显示
    const files = orderFiles(this.shownFiles.files, true);
    const currentPosition = files.findIndex(file => file.path === this.currentFilePath);
    const next = files[currentPosition + (direction === 'next' ? 1 : -1)];
    if (!next) return;
    this.send({ type: 'selectFile', path: next.path });
    await this.openDiff(repository, source, next.path);
  }
}

function isDirectory(fullPath: string): boolean {
  try {
    return fs.statSync(fullPath).isDirectory();
  } catch {
    // 文件已经被删掉了也可以看历史
    return false;
  }
}

/** 完整的提交 hash 只显示前 7 位，分支名原样显示 */
function shortRef(ref: string): string {
  return /^[0-9a-f]{40}$/.test(ref) ? ref.slice(0, 7) : ref;
}
