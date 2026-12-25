import * as branches from '../git/branches';
import * as commit from '../git/commit';
import { GraphLayout } from '../git/GraphLayout';
import { getCommitDetail, getLog } from '../git/log';
import { Repository } from '../git/RepositoryManager';
import { ChangedFile, WebviewMessage } from '../git/types';
import { Controller } from './Controller';

const DEFAULT_GRAPH_COLORS = ['#6f9de8', '#e8a36f', '#6fe8a3', '#e86f9d', '#a36fe8', '#e8e86f'];

/** Git Log 面板的控制器 */
export class LogController extends Controller {
  private branch?: string;
  private author?: string;
  private search?: string;
  /** 当前选中提交的改动文件，用于在 diff 里切换上一个/下一个文件 */
  private detailHash = '';
  private detailFiles: ChangedFile[] = [];
  private currentFilePath = '';

  /** 显示 Log 面板并只看某个分支的提交 */
  async showBranch(branch?: string): Promise<void> {
    this.branch = branch;
    await this.app.host.revealView('log');
    await this.refresh();
  }

  async refresh(): Promise<void> {
    const repository = this.app.repos.active;
    if (!repository || !this.connected) return;
    const { host } = this.app;
    this.send({ type: 'setLoading', loading: true });
    this.send({ type: 'setActiveBranch', branch: this.branch ?? '' });
    try {
      const rawCommits = await getLog(repository.git, {
        branch: this.branch,
        author: this.author,
        search: this.search,
        maxCount: host.setting('maxLogEntries', 1000),
        allBranches: host.setting('showAllBranches', true),
      });
      const commits = GraphLayout.assignLanes(rawCommits, host.setting('graphColors', DEFAULT_GRAPH_COLORS));
      this.send({ type: 'loadCommits', commits, totalCount: commits.length });
    } finally {
      this.send({ type: 'setLoading', loading: false });
    }
  }

  protected async handle(message: WebviewMessage, repository: Repository): Promise<void> {
    const { git } = repository;
    const { host } = this.app;
    switch (message.type) {
      case 'getCommits':
        this.branch = message.branch;
        this.author = message.author;
        this.search = message.search;
        await this.refresh();
        return;
      case 'getCommitDetail': {
        const detail = await getCommitDetail(git, message.hash);
        this.detailHash = detail.hash;
        this.detailFiles = detail.files;
        this.send({ type: 'loadCommitDetail', detail });
        return;
      }
      case 'getFileDiff':
        await this.openDiff(repository, message.hash, message.path);
        return;

      case 'checkout':
        await branches.checkout(git, message.ref);
        host.info(`已切换到 ${shortRef(message.ref)}`);
        break;
      case 'cherryPick':
        await commit.cherryPick(git, message.hash);
        host.info(`已 Cherry-pick ${shortRef(message.hash)}`);
        break;
      case 'revert':
        await commit.revert(git, message.hash);
        host.info(`已撤销 ${shortRef(message.hash)} 的改动，结果在暂存区`);
        break;
      case 'showResetPicker': {
        const mode = await host.pick<commit.ResetMode>(`把当前分支重置到 ${shortRef(message.hash)}`, [
          { id: 'mixed', label: 'mixed', description: '（默认）保留工作区的修改，清空暂存区' },
          { id: 'soft', label: 'soft', description: '保留工作区和暂存区的修改' },
          { id: 'hard', label: 'hard', description: '丢弃所有修改，不可恢复' },
          { id: 'keep', label: 'keep', description: '保留工作区的修改，有冲突就中止' },
        ]);
        if (!mode) return;
        await commit.resetToCommit(git, message.hash, mode);
        host.info(`已重置（${mode}）到 ${shortRef(message.hash)}`);
        break;
      }
      case 'showCreateBranchInput': {
        const name = (await host.input({
          title: `新建分支（基于 ${shortRef(message.hash)}）`,
          prompt: '输入新分支名称',
          placeholder: 'branch-name',
        }))?.trim();
        if (!name) return;
        await branches.createBranch(git, name, message.hash);
        host.info(`已创建并切换到分支 ${name}`);
        break;
      }
      case 'showCreateTagInput': {
        const name = (await host.input({
          title: `新建 Tag（基于 ${shortRef(message.hash)}）`,
          prompt: '输入 Tag 名称',
          placeholder: 'v1.0.0',
        }))?.trim();
        if (!name) return;
        await branches.createTag(git, name, message.hash);
        host.info(`已创建 Tag ${name}`);
        break;
      }
      default:
        return;
    }
    await this.app.refreshAll();
  }

  private async openDiff(repository: Repository, hash: string, filePath: string): Promise<void> {
    this.currentFilePath = filePath;
    await this.app.diff.show(repository, hash, filePath, direction => this.navigate(repository, direction));
  }

  /** 在当前提交的改动文件之间切换上一个或下一个 */
  private async navigate(repository: Repository, direction: 'prev' | 'next'): Promise<void> {
    const currentPosition = this.detailFiles.findIndex(file => file.path === this.currentFilePath);
    const next = this.detailFiles[currentPosition + (direction === 'next' ? 1 : -1)];
    if (next) await this.openDiff(repository, this.detailHash, next.path);
  }
}

/** 完整的提交 hash 只显示前 7 位，分支名原样显示 */
function shortRef(ref: string): string {
  return /^[0-9a-f]{40}$/.test(ref) ? ref.slice(0, 7) : ref;
}
