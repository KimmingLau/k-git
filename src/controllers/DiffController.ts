import * as path from 'path';
import { revertHunk } from '../git/commit';
import { getFileDiff } from '../git/log';
import { Repository, toRepoPath } from '../git/RepositoryManager';
import { WebviewMessage } from '../git/types';
import { Controller } from './Controller';

/** 切换到上一个或下一个文件的回调，由打开 diff 的那个界面提供 */
export type FileNavigator = (direction: 'prev' | 'next') => Promise<void>;

/** Diff 界面的控制器 */
export class DiffController extends Controller {
  private current?: { repository: Repository; hash: string; path: string; navigate: FileNavigator };

  /**
   * 显示一个文件的 diff。
   * hash 是提交 hash，或 STAGED / UNSTAGED / UNTRACKED 表示本地改动。
   */
  async show(repository: Repository, hash: string, filePath: string, navigate: FileNavigator): Promise<void> {
    this.current = { repository, hash, path: filePath, navigate };
    await this.app.host.revealView('diff', `${path.basename(filePath)} (${describeSource(hash)})`);
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!this.current || !this.connected) return;
    const { repository, hash, path: filePath } = this.current;
    const raw = await getFileDiff(repository.git, hash, filePath);
    this.send({ type: 'loadDiff', path: filePath, hash, raw, isStaged: hash === 'STAGED' });
  }

  /** 编辑器里保存了文件：如果正好是当前显示的文件，重新读取 diff */
  async onFileSaved(absolutePath: string): Promise<void> {
    if (!this.current) return;
    if (toRepoPath(this.current.repository, absolutePath) === this.current.path) {
      await this.refresh();
    }
  }

  protected async handle(message: WebviewMessage, repository: Repository): Promise<void> {
    switch (message.type) {
      case 'hunkSelectionChange':
        this.app.sidebar.reportHunkSelection(message.path, message.selectedCount, message.totalCount);
        return;
      case 'navigateToChange':
        await this.app.host.openFile(path.join(repository.root, message.path), message.line);
        return;
      case 'openInEditor':
        await this.app.host.openFile(path.join(repository.root, message.path));
        return;
      case 'openAdjacentFileDiff':
        await this.current?.navigate(message.direction);
        return;
      case 'revertHunk':
        await revertHunk(repository.git, message.hunkPatch, message.isStaged);
        await this.refresh();
        await this.app.refreshAll();
        return;
    }
  }
}

/** 标题里显示的 diff 来源 */
function describeSource(hash: string): string {
  switch (hash) {
    case 'STAGED': return 'Staged';
    case 'UNSTAGED': return 'Unstaged';
    case 'UNTRACKED': return 'New';
    default: return hash.slice(0, 7);
  }
}
