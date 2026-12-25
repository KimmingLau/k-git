import { GitRunner } from './GitRunner';
import { ChangedFile, CommitDetail, RawCommit } from './types';

/** 字段分隔符和记录分隔符，选用提交内容里不会出现的控制字符 */
const FIELD = '\x1f';
const RECORD = '\x1e';

/** 空目录树的固定 hash，用来和"没有父提交的首个提交"做对比 */
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

export interface LogOptions {
  /** 只看某个分支；不传则按 allBranches 决定 */
  branch?: string;
  author?: string;
  /** 搜索词：是提交 hash 就定位到那个提交，否则按提交说明搜索 */
  search?: string;
  maxCount: number;
  /** 没指定分支时，是否显示所有分支和 tag */
  allBranches: boolean;
}

/** 读取提交历史（不含图布局） */
export async function getLog(git: GitRunner, options: LogOptions): Promise<RawCommit[]> {
  const headHash = (await git.tryRun(['rev-parse', '--verify', '-q', 'HEAD']))?.trim();
  // 新仓库还没有任何提交
  if (!headHash) return [];

  const format = `--format=${['%H', '%h', '%s', '%an', '%ae', '%ci', '%cr', '%P', '%D'].join('%x1f')}%x1e`;
  const args = ['log', '--date-order', format];

  const searchedHash = options.search ? await resolveCommitHash(git, options.search) : undefined;
  if (searchedHash) {
    args.push('--max-count=1', searchedHash);
  } else {
    args.push(`--max-count=${options.maxCount}`);
    if (options.author) args.push(`--author=${options.author}`);
    if (options.search) args.push(`--grep=${options.search}`, '--fixed-strings', '--regexp-ignore-case');
    if (options.branch) {
      args.push(options.branch);
    } else if (options.allBranches) {
      // 不用 --all：它会把 stash 等内部引用也带进来
      args.push('--branches', '--remotes', '--tags', 'HEAD');
    }
  }
  args.push('--');

  return parseLog(await git.run(args), headHash);
}

/** 搜索词如果是一个存在的提交 hash，返回完整 hash */
async function resolveCommitHash(git: GitRunner, search: string): Promise<string | undefined> {
  if (!/^[0-9a-f]{4,40}$/i.test(search)) return undefined;
  return (await git.tryRun(['rev-parse', '--verify', '-q', `${search}^{commit}`]))?.trim() || undefined;
}

/** 解析 getLog 里那种格式的 `git log` 输出 */
export function parseLog(output: string, headHash: string): RawCommit[] {
  return output.split(RECORD)
    .map(record => record.replace(/^\n/, ''))
    .filter(Boolean)
    .map(record => {
      const [hash, shortHash, subject, author, authorEmail, date, dateRelative, parents, refs] = record.split(FIELD);
      return {
        hash,
        shortHash,
        subject,
        author,
        authorEmail,
        date,
        dateRelative,
        parents: parents ? parents.split(' ') : [],
        refs: refs ? refs.split(',').map(ref => ref.trim()).filter(Boolean) : [],
        isHead: hash === headHash,
      };
    });
}

/** 读取一个提交的详情和改动文件列表。合并提交按第一个父提交对比 */
export async function getCommitDetail(git: GitRunner, hash: string): Promise<CommitDetail> {
  const format = `--format=${['%H', '%s', '%b', '%an', '%ae', '%ci', '%P'].join('%x1f')}`;
  const meta = await git.run(['show', '-s', format, hash, '--']);
  const [commitHash, subject, body, author, authorEmail, date, parentsText] = meta.replace(/\n$/, '').split(FIELD);
  const parents = parentsText ? parentsText.split(' ') : [];

  const files = await getChangedFiles(git, parents[0] ?? EMPTY_TREE, commitHash);
  return {
    hash: commitHash,
    subject,
    body: body.trimEnd(),
    author,
    authorEmail,
    date,
    parents,
    files,
    stats: {
      files: files.length,
      insertions: files.reduce((sum, file) => sum + file.insertions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    },
  };
}

/** 列出两个版本之间改动的文件，带增删行数 */
export async function getChangedFiles(git: GitRunner, from: string, to: string): Promise<ChangedFile[]> {
  const [nameStatus, numstat] = await Promise.all([
    git.run(['diff', '--name-status', '-M', '-z', from, to, '--']),
    git.run(['diff', '--numstat', '-M', '-z', from, to, '--']),
  ]);
  return parseChangedFiles(nameStatus, numstat);
}

/**
 * 把 `--name-status -z` 和 `--numstat -z` 两份输出合成文件列表。
 * name-status：状态、路径（重命名是 状态、原路径、新路径）。
 * numstat：增\t删\t路径（重命名是 增\t删\t 后面跟 原路径、新路径）；二进制文件增删为 "-"。
 */
export function parseChangedFiles(nameStatus: string, numstat: string): ChangedFile[] {
  const lineCounts = new Map<string, { insertions: number; deletions: number }>();
  const numstatTokens = numstat.split('\0');
  for (let position = 0; position < numstatTokens.length; position++) {
    const token = numstatTokens[position];
    if (!token) continue;
    const [insertions, deletions, inlinePath] = token.split('\t');
    let filePath = inlinePath;
    if (!filePath) {
      // 重命名：跳过原路径，用新路径做键
      position += 2;
      filePath = numstatTokens[position];
    }
    lineCounts.set(filePath, { insertions: parseInt(insertions) || 0, deletions: parseInt(deletions) || 0 });
  }

  const files: ChangedFile[] = [];
  const statusTokens = nameStatus.split('\0');
  for (let position = 0; position < statusTokens.length; position++) {
    const statusCode = statusTokens[position];
    if (!statusCode) continue;
    const status = mapStatus(statusCode[0]);
    let oldPath: string | undefined;
    if (status === 'renamed' || status === 'copied') {
      oldPath = statusTokens[++position];
    }
    const filePath = statusTokens[++position];
    files.push({ path: filePath, oldPath, status, ...(lineCounts.get(filePath) ?? { insertions: 0, deletions: 0 }) });
  }
  return files;
}

function mapStatus(code: string): ChangedFile['status'] {
  switch (code) {
    case 'A': return 'added';
    case 'D': return 'deleted';
    case 'R': return 'renamed';
    case 'C': return 'copied';
    default: return 'modified';
  }
}

/**
 * 取一个文件的 diff 文本。
 * hash 可以是提交 hash，也可以是 LOCAL（工作区对比最近一次提交）、UNTRACKED（未跟踪的新文件）。
 * 重命名的文件要传原路径 oldPath，否则会显示成整个文件新增。
 */
export async function getFileDiff(git: GitRunner, hash: string, filePath: string, oldPath?: string): Promise<string> {
  const diffArgs = ['--diff-algorithm=histogram', '-U3', '-M'];
  const paths = oldPath ? [oldPath, filePath] : [filePath];
  if (hash === 'LOCAL') {
    const hasCommits = await git.tryRun(['rev-parse', '--verify', '-q', 'HEAD']) !== undefined;
    return git.run(['diff', ...diffArgs, hasCommits ? 'HEAD' : EMPTY_TREE, '--', ...paths]);
  }
  if (hash === 'UNTRACKED') {
    // 未跟踪文件没有旧版本，--no-index 和空文件对比；有差异时退出码是 1，属于正常
    return git.run(['diff', '--no-index', ...diffArgs, '--', '/dev/null', filePath], { ignoreExitCode: true });
  }
  const parent = (await git.tryRun(['rev-parse', '--verify', '-q', `${hash}^1`]))?.trim() || EMPTY_TREE;
  return git.run(['diff', ...diffArgs, parent, hash, '--', ...paths]);
}

/** 读取某个版本下文件的内容。ref 为空字符串表示暂存区里的版本 */
export function getFileContentAt(git: GitRunner, ref: string, filePath: string): Promise<string> {
  return git.run(['show', `${ref}:${filePath}`]);
}
