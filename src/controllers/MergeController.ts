import * as path from 'path';
import { getMergeConflict, markResolved, saveMergeResult } from '../git/merge';
import { Repository } from '../git/RepositoryManager';
import { getConflictedFiles } from '../git/status';
import { WebviewMessage } from '../git/types';
import { Controller } from './Controller';
import { FileNavigator } from './DiffController';

/** 合并编辑器的控制器 */
export class MergeController extends Controller {
  private current?: { repository: Repository; path: string; navigate?: FileNavigator };

  /** 打开合并编辑器。不指定文件就打开第一个有冲突的文件 */
  async show(repository: Repository, filePath?: string, navigate?: FileNavigator): Promise<void> {
    const target = filePath ?? (await getConflictedFiles(repository.git))[0];
    if (!target) {
      this.app.host.info('没有需要解决的冲突');
      return;
    }
    this.current = { repository, path: target, navigate };
    await this.app.host.revealView('merge', `Merge: ${path.basename(target)}`);
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!this.current || !this.connected) return;
    const conflict = await getMergeConflict(this.current.repository.git, this.current.path);
    this.send({ type: 'loadMergeConflict', conflict });
  }

  protected async handle(message: WebviewMessage, repository: Repository): Promise<void> {
    const { git } = repository;
    switch (message.type) {
      case 'saveMergeResult':
        await saveMergeResult(git, message.path, message.content);
        this.send({ type: 'operationResult', success: true, message: 'Saved' });
        return;
      case 'markResolved':
        await markResolved(git, message.path);
        await this.app.refreshAll();
        await this.showNextConflict(repository);
        return;
      case 'applyAndContinue':
        await saveMergeResult(git, message.path, message.content);
        await markResolved(git, message.path);
        await this.app.refreshAll();
        await this.showNextConflict(repository);
        return;
      case 'openAdjacentFileMerge':
        await this.current?.navigate?.(message.direction);
        return;
      case 'closeView':
        this.app.host.closeView('merge');
        return;
    }
  }

  /** 当前文件解决后，打开下一个冲突文件；都解决了就关闭编辑器 */
  private async showNextConflict(repository: Repository): Promise<void> {
    const remaining = await getConflictedFiles(repository.git);
    if (remaining.length === 0) {
      this.app.host.closeView('merge');
      this.app.host.info('所有冲突都已解决');
      return;
    }
    await this.show(repository, remaining[0], this.current?.navigate);
  }
}
