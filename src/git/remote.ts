import { getCurrentBranch, getUpstream } from './branches';
import { GitRunner } from './GitRunner';
import { t } from '../i18n';

/** 列出配置的远程仓库名 */
export async function getRemotes(git: GitRunner): Promise<string[]> {
  return (await git.run(['remote'])).split('\n').filter(Boolean);
}

/** 没有跟踪关系时默认用哪个远程：有 origin 用 origin，否则用第一个 */
async function getDefaultRemote(git: GitRunner): Promise<string> {
  const remotes = await getRemotes(git);
  if (remotes.length === 0) throw new Error(t('This repository has no remote configured'));
  return remotes.includes('origin') ? 'origin' : remotes[0];
}

export interface PushResult {
  remote: string;
  branch: string;
  /** 这次推送顺便建立了跟踪关系 */
  setUpstream: boolean;
}

/**
 * 推送一个本地分支（不传则推当前分支）。
 * 分支已有跟踪的远程分支就推到那里；没有则推到默认远程的同名分支并建立跟踪。
 * force 用 --force-with-lease：远程被别人更新过时会拒绝，不会覆盖别人的提交。
 */
export async function push(git: GitRunner, options: { branch?: string; force?: boolean } = {}): Promise<PushResult> {
  const branch = options.branch ?? await getCurrentBranch(git);
  if (!branch) throw new Error(t('HEAD is detached; there is no branch to push'));
  const upstream = await getUpstream(git, branch);
  const remote = upstream?.remote ?? await getDefaultRemote(git);
  const args = ['push'];
  if (options.force) args.push('--force-with-lease');
  if (!upstream) args.push('--set-upstream');
  args.push(remote, upstream ? `${branch}:${upstream.branch}` : branch);
  await git.write(() => git.run(args));
  return { remote, branch, setUpstream: !upstream };
}

/** 拉取当前分支跟踪的远程分支并合并 */
export function pull(git: GitRunner): Promise<string> {
  return git.write(() => git.run(['pull']));
}

/** 不切换分支，直接把一个非当前的本地分支快进到它跟踪的远程分支 */
export async function updateBranch(git: GitRunner, branch: string): Promise<void> {
  const upstream = await getUpstream(git, branch);
  if (!upstream) throw new Error(t('Branch {0} has no upstream branch', branch));
  await git.write(() => git.run(['fetch', upstream.remote, `${upstream.branch}:${branch}`]));
}

/** 获取远程更新。不传 remote 则获取所有远程 */
export function fetch(git: GitRunner, remote?: string): Promise<string> {
  return git.write(() => git.run(remote ? ['fetch', remote] : ['fetch', '--all']));
}
