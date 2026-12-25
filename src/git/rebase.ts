import * as fs from 'fs';
import * as path from 'path';
import { GitRunner } from './GitRunner';
import { RebaseCommit, RebaseStep } from './types';

const FIELD = '\x1f';
const RECORD = '\x1e';

/**
 * 列出可以改写的提交：从 base 之后（不含 base）到 HEAD，按从旧到新排列。
 * 不给 base 就从第一个提交开始。
 */
export async function getRebaseCommits(git: GitRunner, base?: string): Promise<RebaseCommit[]> {
  const range = base ? `${base}..HEAD` : 'HEAD';
  const [log, unpushed] = await Promise.all([
    git.run(['log', '--reverse', '--topo-order', `--format=%H${FIELD}%P${FIELD}%an${FIELD}%at${FIELD}%B${RECORD}`, range]),
    // 不在任何远程分支里的提交，就是还没推送的
    git.run(['rev-list', range, '--not', '--remotes']),
  ]);
  const unpushedHashes = new Set(unpushed.split('\n').filter(Boolean));
  return log.split(RECORD).map(record => record.replace(/^\n/, '')).filter(Boolean).map(record => {
    const [hash, parents, author, timestamp, body] = record.split(FIELD);
    const message = body.trim();
    return {
      hash,
      subject: message.split('\n')[0],
      message,
      author,
      timestamp: Number(timestamp),
      isMerge: parents.split(' ').filter(Boolean).length > 1,
      pushed: !unpushedHashes.has(hash),
    };
  });
}

/** 一个提交的父提交；它是第一个提交时返回 undefined */
export async function getParent(git: GitRunner, hash: string): Promise<string | undefined> {
  return (await git.tryRun(['rev-parse', '--verify', '--quiet', `${hash}^`]))?.trim() || undefined;
}

/** 这个提交是不是在当前分支的历史里 */
export async function isInCurrentBranch(git: GitRunner, hash: string): Promise<boolean> {
  return (await git.tryRun(['merge-base', '--is-ancestor', hash, 'HEAD'])) !== undefined;
}

/**
 * 按给定的步骤改写历史（步骤按从旧到新排列，必须正好覆盖 base 之后到 HEAD 的所有提交）。
 * 中途遇到冲突会停下来并抛出错误，仓库留在"变基进行中"的状态，解决后可以继续。
 */
export function interactiveRebase(git: GitRunner, base: string | undefined, steps: RebaseStep[]): Promise<void> {
  return git.write(async () => {
    const commits = await getRebaseCommits(git, base);
    const known = new Map(commits.map(commit => [commit.hash, commit]));
    if (steps.length !== commits.length || new Set(steps.map(step => step.hash)).size !== steps.length
      || steps.some(step => !known.has(step.hash))) {
      throw new Error('The history changed since the rebase was planned. Reload and try again.');
    }

    // 范围里的提交全部删除：rebase 没有事情可做，直接把分支退回到起点。
    // --keep 会保留没提交的本地改动；本地改动和被删的提交改了同一个文件时 git 会拒绝并说明原因。
    if (steps.every(step => step.action === 'drop')) {
      if (!base) throw new Error('Cannot drop every commit of the branch.');
      await git.run(['reset', '--keep', base]);
      return;
    }

    // 临时文件放在 .git 里：变基中途停在冲突上时这些文件还要用，不能放在会被清掉的临时目录
    const gitDir = path.resolve(git.cwd, (await git.run(['rev-parse', '--git-dir'])).trim());
    const workDir = path.join(gitDir, 'kgit-rebase');
    await fs.promises.rm(workDir, { recursive: true, force: true });
    await fs.promises.mkdir(workDir, { recursive: true });

    const lines: string[] = [];
    // 一组 = 一个保留的提交 + 跟在它后面并入它的 squash / fixup
    let group: { message: string; changed: boolean; authorTime: number } | undefined;
    let messageCount = 0;
    const finishGroup = async () => {
      if (!group?.changed) return;
      // 提交说明通过文件传给 git，不经过命令行，引号和中文都不会出问题
      const messageFile = path.join(workDir, `message-${messageCount++}.txt`);
      await fs.promises.writeFile(messageFile, `${group.message}\n`, 'utf8');
      // 改之前先确认最新的提交还是这一组的那个提交（按作者时间认）。
      // 它如果在解决冲突时变成空提交被 git 丢掉了，就不改，免得把说明改到前一个提交上。
      // --no-verify：只是改提交说明，不应该被检查代码的钩子拦下来
      lines.push(`exec if test "$(git log -1 --format=%at)" = "${group.authorTime}"; then `
        + `git commit --amend --allow-empty --no-verify -F "${toPosix(messageFile)}"; fi`);
    };
    for (const step of steps) {
      const commit = known.get(step.hash)!;
      const original = commit.message;
      if (step.action === 'drop') continue;
      if (step.action === 'pick' || step.action === 'reword') {
        await finishGroup();
        lines.push(`pick ${step.hash}`);
        const message = step.action === 'reword' ? (step.message ?? original).trim() : original;
        group = { message, changed: message !== original, authorTime: commit.timestamp };
      } else {
        // squash 和 fixup 都先让 git 丢掉说明，最后统一用算好的说明改一次
        lines.push(`fixup ${step.hash}`);
        if (group && step.action === 'squash') {
          group.message = `${group.message}\n\n${(step.message ?? original).trim()}`;
          group.changed = true;
        }
      }
    }
    await finishGroup();

    const todoFile = path.join(workDir, 'todo');
    await fs.promises.writeFile(todoFile, `${lines.join('\n')}\n`, 'utf8');
    // git 会调用"编辑器"来编辑步骤清单；这里让它执行一小段脚本，把清单换成我们写好的那份。
    // 在 VSCode 里 process.execPath 是编辑器本身，加上 ELECTRON_RUN_AS_NODE 才会当作 node 运行。
    const copyScript = "require('fs').copyFileSync(process.env.KGIT_REBASE_TODO,process.argv[1])";
    await git.run(['-c', 'core.editor=true', 'rebase', '--interactive', '--autostash', ...(base ? [base] : ['--root'])], {
      env: {
        GIT_SEQUENCE_EDITOR: `"${toPosix(process.execPath)}" -e "${copyScript}"`,
        KGIT_REBASE_TODO: todoFile,
        ELECTRON_RUN_AS_NODE: '1',
      },
    });
  });
}

/** 把 Windows 路径里的反斜杠换成斜杠，这样写进 shell 命令里不会被当成转义符 */
function toPosix(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

/** 撤销最后一个提交：提交没了，它的改动留在工作区里 */
export function undoLastCommit(git: GitRunner): Promise<string> {
  return git.write(() => git.run(['reset', '--soft', 'HEAD~1']));
}
