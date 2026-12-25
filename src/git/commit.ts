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
  /** 只提交文件里的一部分改动时，这里是要提交的完整文件内容；不传则提交工作区里的整个文件 */
  content?: string;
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
    // 整个提交的文件直接从工作区加入；部分提交的文件只把原路径的删除加入，内容另外写
    const paths = changes.flatMap(change => {
      const whole = change.content === undefined ? [change.path] : [];
      return change.oldPath ? [change.oldPath, ...whole] : whole;
    });
    const partial = changes.filter(change => change.content !== undefined);
    const syncPaths = changes.flatMap(change => change.oldPath ? [change.oldPath, change.path] : [change.path]);
    try {
      const hasCommits = await git.tryRun(['rev-parse', '--verify', '-q', 'HEAD']) !== undefined;
      await git.run(hasCommits ? ['read-tree', 'HEAD'] : ['read-tree', '--empty'], { env });
      if (paths.length > 0) {
        // add -A 同时处理新增、修改和删除
        await git.run(['--literal-pathspecs', 'add', '-A', ...PATHS_FROM_STDIN], { env, input: toPathInput(paths) });
      }
      for (const change of partial) {
        await stageContent(git, env, change.path, change.content as string);
      }
      await git.run(buildCommitArgs(options), { env, input: message });
      if (syncPaths.length > 0) {
        // 真正的暂存区还是提交前的样子，把已提交的文件同步成新提交里的内容
        await git.run(['--literal-pathspecs', 'reset', '-q', ...PATHS_FROM_STDIN], { input: toPathInput(syncPaths) });
      }
    } finally {
      await fs.rm(indexFile, { force: true });
      await fs.rm(`${indexFile}.lock`, { force: true });
    }
  });
}

/** 把一份指定的内容（而不是工作区里的文件）放进临时暂存区 */
async function stageContent(git: GitRunner, env: Record<string, string>, filePath: string, content: string): Promise<void> {
  // --path 让 git 按这个文件的规则处理换行符，和 git add 的结果一致
  const blob = (await git.run(['hash-object', '-w', `--path=${filePath}`, '--stdin'], { input: content })).trim();
  // 文件已存在就沿用原来的权限位（例如可执行），新文件用普通文件的 100644
  const existing = await git.run(['ls-files', '-s', '--', filePath], { env });
  const mode = existing.split(' ')[0] || '100644';
  await git.run(['update-index', '--add', '--cacheinfo', `${mode},${blob},${filePath}`], { env });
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

/** 把一个或多个提交应用到当前分支，hashes 按从旧到新的顺序 */
export function cherryPick(git: GitRunner, hashes: string[]): Promise<string> {
  return git.write(() => git.run(['cherry-pick', ...hashes]));
}

/** 撤销一个提交的改动，结果放进暂存区，不自动提交 */
export function revert(git: GitRunner, hash: string): Promise<string> {
  return git.write(() => git.run(['revert', '--no-commit', hash]));
}

/**
 * 检查提交说明的写法：
 * subjectTooLong 第一行超过了限定长度；noBlankLine 第一行后面没有空一行就接着写正文。
 * subjectLimit 为 0 表示不检查长度。
 */
export function findMessageProblems(
  message: string, subjectLimit: number, requireBlankLine: boolean,
): Array<'subjectTooLong' | 'noBlankLine'> {
  const lines = message.trim().split(/\r?\n/);
  const problems: Array<'subjectTooLong' | 'noBlankLine'> = [];
  if (subjectLimit > 0 && lines[0].length > subjectLimit) problems.push('subjectTooLong');
  if (requireBlankLine && lines.length > 1 && lines[1].trim() !== '') problems.push('noBlankLine');
  return problems;
}

export type ResetMode = 'soft' | 'mixed' | 'hard' | 'keep';

export function resetToCommit(git: GitRunner, hash: string, mode: ResetMode): Promise<string> {
  return git.write(() => git.run(['reset', `--${mode}`, hash]));
}

