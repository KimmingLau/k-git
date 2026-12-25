import * as fs from 'fs';
import * as path from 'path';
import { GitRunner } from './GitRunner';
import { Repository } from './RepositoryManager';
import { OperationKind } from './types';

/** 仓库是否停在一个没做完的操作上（合并、变基、cherry-pick、revert），没有则返回 undefined */
export function getOperation(repository: Repository): OperationKind | undefined {
  const exists = (name: string) => fs.existsSync(path.join(repository.gitDir, name));
  // 变基过程中也会出现 CHERRY_PICK_HEAD，所以先判断变基
  if (exists('rebase-merge') || exists('rebase-apply')) return 'rebase';
  if (exists('CHERRY_PICK_HEAD')) return 'cherry-pick';
  if (exists('REVERT_HEAD')) return 'revert';
  if (exists('MERGE_HEAD')) return 'merge';
  return undefined;
}

/** 冲突解决完后继续操作。提交说明沿用 git 准备好的，不弹编辑器 */
export function continueOperation(git: GitRunner, operation: OperationKind): Promise<string> {
  return git.write(() => git.run(['-c', 'core.editor=true', operation, '--continue']));
}

/** 放弃操作，回到操作开始前的状态 */
export function abortOperation(git: GitRunner, operation: OperationKind): Promise<string> {
  return git.write(() => git.run([operation, '--abort']));
}

/** 跳过当前这个提交，继续处理后面的（合并不支持跳过） */
export function skipOperation(git: GitRunner, operation: Exclude<OperationKind, 'merge'>): Promise<string> {
  return git.write(() => git.run([operation, '--skip']));
}
