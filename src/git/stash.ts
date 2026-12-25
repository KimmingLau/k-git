import { GitRunner } from './GitRunner';
import { StashInfo } from './types';

/** 列出所有 stash，新的在前 */
export async function getStashes(git: GitRunner): Promise<StashInfo[]> {
  const output = await git.tryRun(['stash', 'list', '--format=%gd%x1f%H%x1f%gs%x1f%ct']);
  if (!output) return [];
  return output.split('\n').filter(Boolean).map(line => {
    const [ref, hash, message, timestamp] = line.split('\x1f');
    // git 自动加的 "On 分支名: " 前缀去掉，只留用户写的说明
    return { ref, hash, message: message.replace(/^On [^:]+: /, ''), timestamp: Number(timestamp) };
  });
}

/** 把所有本地改动（包括未跟踪的文件）存进 stash，工作区恢复干净 */
export function stashChanges(git: GitRunner, message: string): Promise<string> {
  const args = ['stash', 'push', '--include-untracked'];
  if (message) args.push('-m', message);
  return git.write(() => git.run(args));
}

/** 把 stash 里的改动放回工作区，stash 记录保留 */
export function applyStash(git: GitRunner, ref: string): Promise<string> {
  return git.write(() => git.run(['stash', 'apply', ref]));
}

/** 把 stash 里的改动放回工作区，并删掉这条 stash 记录 */
export function popStash(git: GitRunner, ref: string): Promise<string> {
  return git.write(() => git.run(['stash', 'pop', ref]));
}

export function dropStash(git: GitRunner, ref: string): Promise<string> {
  return git.write(() => git.run(['stash', 'drop', ref]));
}

/** 从 stash 创建时所在的提交新建一个分支，把改动放进去，并删掉这条 stash 记录 */
export function branchFromStash(git: GitRunner, branchName: string, ref: string): Promise<string> {
  return git.write(() => git.run(['stash', 'branch', branchName, ref]));
}
