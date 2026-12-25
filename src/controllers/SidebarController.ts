import * as branches from '../git/branches';
import * as commit from '../git/commit';
import * as remote from '../git/remote';
import { Repository } from '../git/RepositoryManager';
import { getStatus } from '../git/status';
import { StatusFile, WebviewMessage } from '../git/types';
import { Controller } from './Controller';

/** 文件导航列表里的一项：冲突文件用合并编辑器打开，其他用 diff 打开 */
interface NavigationEntry {
  path: string;
  kind: 'conflict' | 'diff';
  hash: string;
}

/** 侧边栏（提交面板 + 分支列表）的控制器 */
export class SidebarController extends Controller {
  private files: StatusFile[] = [];
  private currentFilePath = '';

  async refresh(): Promise<void> {
    const repository = this.app.repos.active;
    if (!repository || !this.connected) return;
    const [files, branchList] = await Promise.all([
      getStatus(repository.git),
      branches.getBranches(repository.git),
    ]);
    this.files = files;
    this.send({ type: 'loadStatus', files });
    this.send({ type: 'loadBranches', branches: branchList });
  }

  /** diff 界面里勾选的代码块数量变了，转告侧边栏更新文件前的勾选框 */
  reportHunkSelection(filePath: string, selectedCount: number, totalCount: number): void {
    this.send({ type: 'fileHunkSelection', path: filePath, selectedCount, totalCount });
  }

  protected async handle(message: WebviewMessage, repository: Repository): Promise<void> {
    const { git } = repository;
    const { host } = this.app;
    switch (message.type) {
      // ── 提交面板 ─────────────────────────────────────────
      case 'getStatus':
      case 'getBranches':
        await this.refresh();
        return;
      case 'getFileDiff':
        await this.openDiff(repository, message.hash, message.path);
        return;
      case 'stageFile':
        await commit.stageFile(git, message.path);
        break;
      case 'unstageFile':
        await commit.unstageFile(git, message.path, message.isNew);
        break;
      case 'intentToAdd':
        await commit.intentToAdd(git, message.path);
        break;
      case 'deleteFile':
        await commit.deleteFile(git, message.path);
        break;
      case 'rollbackFile':
        if (message.staged) await commit.unstageFile(git, message.path);
        await commit.rollbackFile(git, message.path);
        break;
      case 'stageAll':
        await commit.stageAll(git);
        break;
      case 'unstageAll':
        await commit.unstageAll(git);
        break;
      case 'commit':
        await commit.commit(git, message.message, { amend: message.amend, signoff: message.signoff });
        host.info(message.amend ? '已修改提交' : '提交成功');
        break;
      case 'commitAndPush': {
        const result = await host.withProgress('正在提交并推送…', async () => {
          await commit.commit(git, message.message, { amend: message.amend, signoff: message.signoff });
          return remote.push(git);
        });
        const upstreamNote = result.setUpstream ? `（已设置跟踪 ${result.remote}/${result.branch}）` : '';
        host.info(`提交并推送成功${upstreamNote}`);
        break;
      }
      case 'getLastCommitMessage':
        this.send({ type: 'loadLastCommitMessage', message: await commit.getLastCommitMessage(git) });
        return;

      // ── 分支 ─────────────────────────────────────────────
      case 'checkout':
        await branches.checkout(git, message.ref);
        host.info(`已切换到 ${message.ref}`);
        break;
      case 'showCreateBranchInputFrom': {
        const name = (await host.input({
          title: `新建分支（基于 ${message.from}）`,
          prompt: '输入新分支名称',
          placeholder: 'branch-name',
        }))?.trim();
        if (!name) return;
        await branches.createBranch(git, name, message.from);
        host.info(`已创建并切换到分支 ${name}`);
        break;
      }
      case 'deleteBranch': {
        const question = message.force
          ? `强制删除分支 "${message.name}"？未合并的提交会丢失。`
          : `删除分支 "${message.name}"？`;
        if (!await host.confirm(question, '删除')) return;
        if (message.remote) {
          await host.withProgress('正在删除远程分支…', () => branches.deleteRemoteBranch(git, message.name));
        } else {
          await branches.deleteBranch(git, message.name, message.force);
        }
        host.info(`已删除 ${message.name}`);
        break;
      }
      case 'merge':
        if (!await host.confirm(`把 "${message.branch}" 合并到当前分支？`, '合并')) return;
        await branches.merge(git, message.branch);
        host.info(`已合并 ${message.branch}`);
        break;
      case 'rebase':
        if (!await host.confirm(`把当前分支变基到 "${message.branch}" 上？`, '变基')) return;
        await branches.rebase(git, message.branch);
        host.info(`已变基到 ${message.branch}`);
        break;
      case 'push':
        await host.withProgress('正在推送…', () => remote.push(git, { branch: message.branch }));
        host.info('推送成功');
        break;
      case 'pull': {
        const current = await branches.getCurrentBranch(git);
        const isCurrent = !message.branch || message.branch === current;
        await host.withProgress('正在拉取…', async () => {
          if (isCurrent) await remote.pull(git);
          else await remote.updateBranch(git, message.branch as string);
        });
        host.info('拉取成功');
        break;
      }
      case 'fetch':
        await host.withProgress('正在获取远程更新…', () => remote.fetch(git));
        host.info('获取成功');
        break;

      case 'openMergeForFile':
        this.currentFilePath = message.path;
        await this.app.merge.show(repository, message.path, direction => this.navigate(repository, direction));
        return;
      case 'getCommits':
        await this.app.log.showBranch(message.branch);
        return;
      default:
        return;
    }
    await this.app.refreshAll();
  }

  private async openDiff(repository: Repository, hash: string, filePath: string): Promise<void> {
    this.currentFilePath = filePath;
    await this.app.diff.show(repository, hash, filePath, direction => this.navigate(repository, direction));
  }

  /** 所有可以逐个查看的文件，顺序和界面一致：冲突 → 已暂存 → 未暂存 → 未跟踪 */
  private buildNavigationList(): NavigationEntry[] {
    const isUntracked = (file: StatusFile) => file.index === '?' || file.working === '?';
    const diffHash = (file: StatusFile) => {
      const isIntentToAdd = file.index === ' ' && file.working === 'A';
      if (isUntracked(file) || isIntentToAdd) return 'UNTRACKED';
      return file.staged ? 'STAGED' : 'UNSTAGED';
    };
    const toDiffEntry = (file: StatusFile): NavigationEntry => ({ path: file.path, kind: 'diff', hash: diffHash(file) });
    return [
      ...this.files.filter(file => file.conflict).map((file): NavigationEntry => ({ path: file.path, kind: 'conflict', hash: '' })),
      ...this.files.filter(file => file.staged).map(toDiffEntry),
      ...this.files.filter(file => !file.staged && !file.conflict && !isUntracked(file)).map(toDiffEntry),
      ...this.files.filter(isUntracked).map(toDiffEntry),
    ];
  }

  /** 跳到上一个或下一个文件 */
  private async navigate(repository: Repository, direction: 'prev' | 'next'): Promise<void> {
    const list = this.buildNavigationList();
    if (list.length === 0) return;
    const currentPosition = list.findIndex(entry => entry.path === this.currentFilePath);
    let nextPosition: number;
    if (direction === 'next') {
      nextPosition = currentPosition < 0 ? 0 : Math.min(currentPosition + 1, list.length - 1);
    } else {
      nextPosition = currentPosition < 0 ? list.length - 1 : Math.max(currentPosition - 1, 0);
    }
    // 已经是第一个或最后一个
    if (nextPosition === currentPosition) return;

    const next = list[nextPosition];
    if (next.kind === 'conflict') {
      this.app.host.closeView('diff');
      this.currentFilePath = next.path;
      await this.app.merge.show(repository, next.path, nextDirection => this.navigate(repository, nextDirection));
    } else {
      this.app.host.closeView('merge');
      await this.openDiff(repository, next.hash, next.path);
    }
  }
}
