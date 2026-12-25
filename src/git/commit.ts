import * as fs from 'fs/promises';
import * as path from 'path';
import { GitRunner } from './GitRunner';

export function stageFile(git: GitRunner, filePath: string): Promise<string> {
  return git.write(() => git.run(['add', '--', filePath]));
}

/** 把未跟踪的新文件登记进 git，但先不暂存它的内容 */
export function intentToAdd(git: GitRunner, filePath: string): Promise<string> {
  return git.write(() => git.run(['add', '-N', '--', filePath]));
}

/** 取消暂存。isNew 表示这是新文件：取消后仍保留"已登记"状态，让它留在 Changes 列表里 */
export function unstageFile(git: GitRunner, filePath: string, isNew = false): Promise<string> {
  return git.write(async () => {
    if (isNew) {
      await git.run(['rm', '--cached', '-f', '--', filePath]);
      return git.run(['add', '-N', '--', filePath]);
    }
    return git.run(['reset', '-q', 'HEAD', '--', filePath]);
  });
}

export function stageAll(git: GitRunner): Promise<string> {
  return git.write(() => git.run(['add', '-A']));
}

export function unstageAll(git: GitRunner): Promise<string> {
  return git.write(() => git.run(['reset', '-q', 'HEAD']));
}

export interface CommitOptions {
  amend?: boolean;
  signoff?: boolean;
}

/** 提交已暂存的内容。提交说明从标准输入传给 git，多行和特殊字符都不会出问题 */
export function commit(git: GitRunner, message: string, options: CommitOptions = {}): Promise<string> {
  const args = ['commit', '-F', '-'];
  if (options.amend) args.push('--amend');
  if (options.signoff) args.push('--signoff');
  return git.write(() => git.run(args, { input: message }));
}

/** 最近一次提交的完整说明；仓库还没有提交时返回空字符串 */
export async function getLastCommitMessage(git: GitRunner): Promise<string> {
  return (await git.tryRun(['log', '-1', '--format=%B']))?.trim() ?? '';
}

export function cherryPick(git: GitRunner, hash: string): Promise<string> {
  return git.write(() => git.run(['cherry-pick', hash]));
}

/** 撤销一个提交的改动，结果放进暂存区，不自动提交 */
export function revert(git: GitRunner, hash: string): Promise<string> {
  return git.write(() => git.run(['revert', '--no-commit', hash]));
}

export type ResetMode = 'soft' | 'mixed' | 'hard' | 'keep';

export function resetToCommit(git: GitRunner, hash: string, mode: ResetMode): Promise<string> {
  return git.write(() => git.run(['reset', `--${mode}`, hash]));
}

/** 从磁盘删除一个文件（用于未跟踪文件） */
export function deleteFile(git: GitRunner, filePath: string): Promise<void> {
  return fs.unlink(path.join(git.cwd, filePath));
}

/** 丢弃一个文件的改动，恢复成最近一次提交的内容 */
export function rollbackFile(git: GitRunner, filePath: string): Promise<string> {
  return git.write(() => git.run(['checkout', 'HEAD', '--', filePath]));
}

/** 撤销 diff 里的一块改动。staged 为 true 时只从暂存区撤销，否则从工作区文件撤销 */
export function revertHunk(git: GitRunner, hunkPatch: string, staged: boolean): Promise<string> {
  const args = ['apply', '-R', '--whitespace=nowarn'];
  if (staged) args.push('--cached');
  return git.write(() => git.run([...args, '-'], { input: hunkPatch }));
}
