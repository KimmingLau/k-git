import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { GitRunner } from './GitRunner';

export interface CommitOptions {
  amend?: boolean;
  signoff?: boolean;
}

/** 要提交的一个文件；重命名的文件要带上原路径，这样旧文件的删除也会被提交 */
export interface CommitPath {
  path: string;
  oldPath?: string;
}

/** 让 git 从标准输入读路径列表：路径之间用 NUL 分隔，并且按字面匹配（文件名里的 * ? [ 不当通配符） */
const PATHS_FROM_STDIN = ['--pathspec-from-file=-', '--pathspec-file-nul'];

function toPathInput(paths: string[]): string {
  return paths.join('\0');
}

/**
 * 只提交勾选的文件，不管暂存区里原来有什么。
 * 做法：另建一个临时暂存区，内容先等于最近一次提交，再把勾选的文件加进去，用它来提交。
 * 用户在命令行里暂存的其他文件不受影响；提交钩子照常执行。
 */
export function commitChanges(
  git: GitRunner,
  message: string,
  changes: CommitPath[],
  options: CommitOptions = {},
): Promise<void> {
  return git.write(async () => {
    const indexFile = path.join(os.tmpdir(), `kgit-index-${process.pid}-${Date.now()}`);
    const env = { GIT_INDEX_FILE: indexFile };
    const paths = changes.flatMap(change => change.oldPath ? [change.oldPath, change.path] : [change.path]);
    try {
      const hasCommits = await git.tryRun(['rev-parse', '--verify', '-q', 'HEAD']) !== undefined;
      await git.run(hasCommits ? ['read-tree', 'HEAD'] : ['read-tree', '--empty'], { env });
      if (paths.length > 0) {
        // add -A 同时处理新增、修改和删除
        await git.run(['--literal-pathspecs', 'add', '-A', ...PATHS_FROM_STDIN], { env, input: toPathInput(paths) });
      }
      await git.run(buildCommitArgs(options), { env, input: message });
      if (paths.length > 0) {
        // 真正的暂存区还是提交前的样子，把已提交的文件同步成新提交里的内容
        await git.run(['--literal-pathspecs', 'reset', '-q', ...PATHS_FROM_STDIN], { input: toPathInput(paths) });
      }
    } finally {
      await fs.rm(indexFile, { force: true });
      await fs.rm(`${indexFile}.lock`, { force: true });
    }
  });
}

/**
 * 提交所有已跟踪文件的改动。
 * 合并进行中时用它：合并提交必须包含全部结果，不能只提交一部分文件。
 */
export function commitAll(git: GitRunner, message: string, options: CommitOptions = {}): Promise<string> {
  return git.write(() => git.run([...buildCommitArgs(options), '-a'], { input: message }));
}

/** 提交说明从标准输入传给 git，多行和特殊字符都不会出问题 */
function buildCommitArgs(options: CommitOptions): string[] {
  const args = ['commit', '-F', '-'];
  if (options.amend) args.push('--amend');
  if (options.signoff) args.push('--signoff');
  return args;
}

/** 最近一次提交的完整说明；仓库还没有提交时返回空字符串 */
export async function getLastCommitMessage(git: GitRunner): Promise<string> {
  return (await git.tryRun(['log', '-1', '--format=%B']))?.trim() ?? '';
}

/** 当前用户最近写过的提交说明（去重，新的在前），用来快速重填 */
export async function getMessageHistory(git: GitRunner, limit = 20): Promise<string[]> {
  const email = (await git.tryRun(['config', 'user.email']))?.trim();
  const args = ['log', '--max-count=100', '--format=%B%x1e'];
  if (email) args.push(`--author=${email}`, '--fixed-strings');
  const output = await git.tryRun(args);
  if (!output) return [];
  const messages = output.split('\x1e').map(message => message.trim()).filter(Boolean);
  return [...new Set(messages)].slice(0, limit);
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

/** 撤销 diff 里的一块改动：把这块改动从工作区文件里反向打回去 */
export function revertHunk(git: GitRunner, hunkPatch: string): Promise<string> {
  return git.write(() => git.run(['apply', '-R', '--whitespace=nowarn', '-'], { input: hunkPatch }));
}
