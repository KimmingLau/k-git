import { GitRunner } from './GitRunner';
import { BranchInfo, TagInfo } from './types';

const LOCAL_PREFIX = 'refs/heads/';
const REMOTE_PREFIX = 'refs/remotes/';

/** 列出所有本地分支和远程分支 */
export async function getBranches(git: GitRunner): Promise<BranchInfo[]> {
  const fields = [
    '%(refname)', '%(HEAD)', '%(upstream:short)', '%(upstream:track,nobracket)',
    '%(objectname:short)', '%(contents:subject)', '%(creatordate:relative)', '%(worktreepath)',
  ];
  const output = await git.run(['for-each-ref', `--format=${fields.join('%00')}`, LOCAL_PREFIX, REMOTE_PREFIX]);
  return parseBranches(output);
}

/** 解析 getBranches 里那种格式的 `git for-each-ref` 输出 */
export function parseBranches(output: string): BranchInfo[] {
  const branches: BranchInfo[] = [];
  for (const line of output.split('\n')) {
    if (!line) continue;
    const [refName, head, upstream, track, shortHash, subject, dateRelative, worktreePath] = line.split('\0');
    // 用引用的完整前缀判断是不是远程分支，本地分支名里带 "/" 也不会误判
    const isRemote = refName.startsWith(REMOTE_PREFIX);
    const name = refName.slice((isRemote ? REMOTE_PREFIX : LOCAL_PREFIX).length);
    // origin/HEAD 只是指向默认分支的别名，不当作分支显示
    if (isRemote && name.endsWith('/HEAD')) continue;
    branches.push({
      name,
      isHead: head === '*',
      isRemote,
      upstream: upstream || undefined,
      ahead: parseInt(track.match(/ahead (\d+)/)?.[1] ?? '0'),
      behind: parseInt(track.match(/behind (\d+)/)?.[1] ?? '0'),
      lastCommitHash: shortHash,
      lastCommitSubject: subject,
      lastCommitDate: dateRelative,
      // 当前分支的 worktree 就是正在用的这个目录，不算被占用
      worktreePath: head === '*' ? undefined : worktreePath || undefined,
    });
  }
  return branches;
}

/** 当前分支名；HEAD 没有指向分支时返回 undefined */
export async function getCurrentBranch(git: GitRunner): Promise<string | undefined> {
  return (await git.tryRun(['symbolic-ref', '--short', '-q', 'HEAD']))?.trim() || undefined;
}

/** 本地分支跟踪的远程分支，例如 { remote: 'origin', branch: 'main' }；没设置则返回 undefined */
export async function getUpstream(git: GitRunner, branch: string): Promise<{ remote: string; branch: string } | undefined> {
  const output = await git.run([
    'for-each-ref', '--format=%(upstream:remotename)%00%(upstream:short)', `${LOCAL_PREFIX}${branch}`,
  ]);
  const [remote, shortName] = output.trim().split('\0');
  if (!remote || !shortName) return undefined;
  return { remote, branch: shortName.slice(remote.length + 1) };
}

export function checkout(git: GitRunner, ref: string): Promise<string> {
  return git.write(() => git.run(['checkout', ref, '--']));
}

/** 新建分支并切换过去；from 不传则基于当前提交 */
export function createBranch(git: GitRunner, name: string, from?: string): Promise<string> {
  return git.write(() => git.run(from ? ['checkout', '-b', name, from] : ['checkout', '-b', name]));
}

export function deleteBranch(git: GitRunner, name: string, force = false): Promise<string> {
  return git.write(() => git.run(['branch', force ? '-D' : '-d', name]));
}

/** 删除远程仓库上的分支。remoteBranch 形如 origin/feature/x */
export function deleteRemoteBranch(git: GitRunner, remoteBranch: string): Promise<string> {
  const separator = remoteBranch.indexOf('/');
  const remote = remoteBranch.slice(0, separator);
  const branch = remoteBranch.slice(separator + 1);
  return git.write(() => git.run(['push', remote, '--delete', branch]));
}

export function merge(git: GitRunner, branch: string): Promise<string> {
  return git.write(() => git.run(['merge', branch]));
}

/** 变基到 onto 上。传了 branch 就先切到那个分支再变基，不传则变基当前分支 */
export function rebase(git: GitRunner, onto: string, branch?: string): Promise<string> {
  return git.write(() => git.run(branch ? ['rebase', onto, branch] : ['rebase', onto]));
}


export function renameBranch(git: GitRunner, oldName: string, newName: string): Promise<string> {
  return git.write(() => git.run(['branch', '-m', oldName, newName]));
}

/** 丢弃本地改动，强行切换到某个分支或提交 */
export function forceCheckout(git: GitRunner, ref: string): Promise<string> {
  return git.write(() => git.run(['checkout', '-f', ref, '--']));
}

/** 远程分支对应的本地分支名，例如 origin/feature/x → feature/x */
export function toLocalName(remoteBranch: string): string {
  return remoteBranch.slice(remoteBranch.indexOf('/') + 1);
}

/**
 * 检出一个远程分支（例如 origin/feature/x）：
 * 本地已有同名分支就直接切过去，否则新建一个跟踪它的本地分支。
 */
export async function checkoutRemoteBranch(git: GitRunner, remoteBranch: string, existingLocal: string[]): Promise<string> {
  const localName = toLocalName(remoteBranch);
  if (existingLocal.includes(localName)) {
    await checkout(git, localName);
  } else {
    await git.write(() => git.run(['checkout', '-b', localName, '--track', remoteBranch]));
  }
  return localName;
}

/** 列出所有 tag，新的在前 */
export async function getTags(git: GitRunner): Promise<TagInfo[]> {
  const output = await git.run([
    'for-each-ref', '--sort=-creatordate', '--format=%(refname:short)%00%(objectname:short)%00%(contents:subject)', 'refs/tags',
  ]);
  return output.split('\n').filter(Boolean).map(line => {
    const [name, hash, subject] = line.split('\0');
    return { name, hash, subject };
  });
}

/** 新建 tag；带说明时建的是有说明的 tag（annotated），否则是轻量 tag */
export function createTag(git: GitRunner, name: string, target: string, message?: string): Promise<string> {
  const args = message ? ['tag', '-a', name, target, '-F', '-'] : ['tag', name, target];
  return git.write(() => git.run(args, { input: message }));
}

export function deleteTag(git: GitRunner, name: string): Promise<string> {
  return git.write(() => git.run(['tag', '-d', name]));
}
