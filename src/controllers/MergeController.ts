import * as path from 'path';
import { acceptSide, ConflictSide, getMergeConflict, markResolved, saveMergeResult } from '../git/merge';
import { getOperation } from '../git/operation';
import { Repository } from '../git/RepositoryManager';
import { getConflictedFiles } from '../git/status';
import { MergeConflict, OperationKind, WebviewMessage } from '../git/types';
import { Controller } from './Controller';
import { FileNavigator } from './DiffController';
import { t } from '../i18n';

/** 全部冲突解决后，问用户要不要继续没做完的操作 */
const CONTINUE_QUESTIONS: Record<Exclude<OperationKind, 'merge'>, () => string> = {
  rebase: () => t('All conflicts resolved. Continue the rebase?'),
  'cherry-pick': () => t('All conflicts resolved. Continue the cherry-pick?'),
  revert: () => t('All conflicts resolved. Continue the revert?'),
};

/** 合并编辑器的控制器，也负责"整个文件用某一边的版本" */
export class MergeController extends Controller {
  private current?: { repository: Repository; conflict: MergeConflict; navigate?: FileNavigator };

  /** 打开合并编辑器。不指定文件就打开第一个有冲突的文件 */
  async show(repository: Repository, filePath?: string, navigate?: FileNavigator): Promise<void> {
    const target = filePath ?? (await getConflictedFiles(repository.git))[0];
    if (!target) {
      this.app.host.info(t('No conflicts to resolve'));
      return;
    }
    const conflict = await getMergeConflict(repository.git, target);
    // 一边删了文件，或者文件不是文本：没法逐行合并，让用户整个文件选一边
    if (conflict.oursDeleted || conflict.theirsDeleted || conflict.unsupported) {
      await this.chooseVersion(repository, conflict);
      return;
    }
    this.current = { repository, conflict, navigate };
    await this.app.host.revealView('merge', t('Merge: {0}', path.basename(target)));
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!this.current || !this.connected) return;
    // 冲突期间三个版本不会变，直接用打开时读到的内容
    this.send({ type: 'loadMergeConflict', conflict: this.current.conflict });
  }

  /** 冲突文件整个用某一边的版本，然后处理剩下的冲突 */
  async resolveWithSide(repository: Repository, filePaths: string[], side: ConflictSide): Promise<void> {
    await acceptSide(repository.git, filePaths, side);
    await this.app.refreshAll();
    await this.afterResolved(repository, filePaths);
  }

  protected async handle(message: WebviewMessage, repository: Repository): Promise<void> {
    const { git } = repository;
    switch (message.type) {
      case 'applyAndContinue': {
        const unresolved = message.unresolved ?? 0;
        if (unresolved > 0 && !await this.app.host.confirm(
          t('{0} conflicts in this file are not resolved yet. Apply anyway?', unresolved), t('Apply'))) return;
        await saveMergeResult(git, message.path, message.content);
        await markResolved(git, message.path);
        await this.app.refreshAll();
        await this.afterResolved(repository, [message.path]);
        return;
      }
      case 'openAdjacentFileMerge':
        await this.current?.navigate?.(message.direction);
        return;
      case 'closeView':
        this.closeEditor();
        return;
    }
  }

  /** 让用户在两个版本里选一个（用于一边删了文件，或文件不能逐行合并的情况） */
  private async chooseVersion(repository: Repository, conflict: MergeConflict): Promise<void> {
    const name = path.basename(conflict.path);
    let title: string;
    if (conflict.oursDeleted && !conflict.theirsDeleted) {
      title = t('{0} was deleted in {1} and changed in {2}', name, conflict.oursLabel, conflict.theirsLabel);
    } else if (conflict.theirsDeleted && !conflict.oursDeleted) {
      title = t('{0} was changed in {1} and deleted in {2}', name, conflict.oursLabel, conflict.theirsLabel);
    } else {
      title = t('{0} cannot be merged line by line. Choose a version', name);
    }
    const describe = (label: string, deleted: boolean) =>
      deleted ? t('Delete the file, as in {0}', label) : t('Use the version from {0}', label);
    const side = await this.app.host.pick<ConflictSide>(title, [
      { id: 'ours', label: describe(conflict.oursLabel, conflict.oursDeleted) },
      { id: 'theirs', label: describe(conflict.theirsLabel, conflict.theirsDeleted) },
    ]);
    if (side) await this.resolveWithSide(repository, [conflict.path], side);
  }

  /**
   * 解决了一些冲突文件之后：还有冲突，并且合并编辑器里开着的正是刚解决的文件，就换成下一个；
   * 全部解决了，就关掉编辑器并提示下一步。
   */
  private async afterResolved(repository: Repository, resolvedPaths: string[]): Promise<void> {
    const remaining = await getConflictedFiles(repository.git);
    // 用户自己把合并编辑器关掉了的话，不再替他打开下一个文件
    const editing = this.connected ? this.current?.conflict.path : undefined;
    if (remaining.length > 0) {
      if (editing && resolvedPaths.includes(editing)) await this.show(repository, remaining[0], this.current?.navigate);
      return;
    }
    if (editing) this.closeEditor();
    const operation = getOperation(repository);
    if (!operation) {
      this.app.host.info(t('All conflicts resolved'));
    } else if (operation === 'merge') {
      this.app.host.info(t('All conflicts resolved. Commit to finish the merge.'));
    } else if (await this.app.host.confirm(CONTINUE_QUESTIONS[operation](), t('Continue'))) {
      await this.app.sidebar.runOperationAction(repository, 'continue');
    }
  }

  private closeEditor(): void {
    this.current = undefined;
    this.app.host.closeView('merge');
  }
}
