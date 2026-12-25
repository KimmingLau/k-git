import { t } from '../i18n';
import { getCurrentBranch, getUpstream } from './branches';
import { GitRunner } from './GitRunner';

/** 列出配置的远程仓库名 */
export async function getRemotes(git: GitRunner): Promise<string[]> {
  return (await git.run(['remote'])).split('\n').filter(Boolean);
}

/** 没有跟踪关系时默认用哪个远程：有 origin 用 origin，否则用第一个 */
export async function getDefaultRemote(git: GitRunner): Promise<string> {
  const remotes = await getRemotes(git);
  if (remotes.length === 0) throw new Error(t('This repository has no remote configured'));
  return remotes.includes('origin') ? 'origin' : remotes[0];
}

/** 一次推送会推到哪里、推哪些提交 */
export interface PushPlan {
  branch: string;
  remote: string;
  /** 远程上的分支名 */
  remoteBranch: string;
  /** 远程上还没有这个分支，推送时会新建并建立跟踪 */
  isNewBranch: boolean;
  /** 要推送的提交的标题，新的在前 */
  commits: string[];
  /** 远程上有本地没有的提交：普通推送会被拒绝，需要先拉取或强制推送 */
  behind: number;
}

/** 算出推送一个本地分支（不传则是当前分支）会做什么，用来在推送前给用户看 */
export async function planPush(git: GitRunner, branchName?: string): Promise<PushPlan> {
  const branch = branchName ?? await getCurrentBranch(git);
  if (!branch) throw new Error(t('HEAD is detached; there is no branch to push'));
  const upstream = await getUpstream(git, branch);
  const remote = upstream?.remote ?? await getDefaultRemote(git);
  const remoteBranch = upstream?.branch ?? branch;
  const remoteRef = `refs/remotes/${remote}/${remoteBranch}`;
  const exists = await git.tryRun(['rev-parse', '--verify', '-q', remoteRef]) !== undefined;
  const subjects = async (range: string[]) => (await git.run(['log', '--format=%s', ...range, '--'])).split('\n').filter(Boolean);
  return {
    branch,
    remote,
    remoteBranch,
    isNewBranch: !exists,
    // 远程没有这个分支时，要推的是所有远程都还没有的提交
    commits: await subjects(exists ? [`${remoteRef}..${branch}`] : [branch, '--not', '--remotes']),
    behind: exists ? (await subjects([`${branch}..${remoteRef}`])).length : 0,
  };
}

export interface PushOptions {
  /** 用 --force-with-lease 强推：远程被别人更新过时会拒绝，不会覆盖别人的提交 */
  force?: boolean;
  /** 连同 tag 一起推 */
  tags?: boolean;
}

/** 按 planPush 算出的目标推送；远程上没有这个分支时顺便建立跟踪关系 */
export async function push(git: GitRunner, plan: PushPlan, options: PushOptions = {}): Promise<void> {
  const args = ['push'];
  if (options.force) args.push('--force-with-lease');
  if (options.tags) args.push('--follow-tags');
  if (plan.isNewBranch) args.push('--set-upstream');
  args.push(plan.remote, `${plan.branch}:${plan.remoteBranch}`);
  await git.write(() => git.run(args));
}

/**
 * 拉取当前分支跟踪的远程分支。
 * method 决定怎么并进来：merge 生成合并，rebase 把本地提交挪到远程提交之后。
 * 本地有没提交的改动时先自动存起来，完成后再恢复。
 */
export function pull(git: GitRunner, method: 'merge' | 'rebase'): Promise<string> {
  return git.write(() => git.run(['pull', method === 'rebase' ? '--rebase' : '--no-rebase', '--autostash']));
}

/** 不切换分支，直接把一个非当前的本地分支快进到它跟踪的远程分支 */
export async function updateBranch(git: GitRunner, branch: string): Promise<void> {
  const upstream = await getUpstream(git, branch);
  if (!upstream) throw new Error(t('Branch {0} has no upstream branch', branch));
  await git.write(() => git.run(['fetch', upstream.remote, `${upstream.branch}:${branch}`]));
}

/** 获取所有远程的更新，并清掉远程上已经删除的分支 */
export function fetchAll(git: GitRunner): Promise<string> {
  return git.write(() => git.run(['fetch', '--all', '--prune']));
}

/** 把一个 tag 推到默认远程 */
export async function pushTag(git: GitRunner, name: string): Promise<void> {
  const remote = await getDefaultRemote(git);
  await git.write(() => git.run(['push', remote, `refs/tags/${name}`]));
}

/** 删除默认远程上的一个 tag */
export async function deleteRemoteTag(git: GitRunner, name: string): Promise<void> {
  const remote = await getDefaultRemote(git);
  await git.write(() => git.run(['push', remote, '--delete', `refs/tags/${name}`]));
}
