import { GitRunner } from './GitRunner';
import { ChangedFile, CommitDetail, RawCommit, RefLabel } from './types';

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
  /** 只看这个时间之后的提交，git 认识的写法都行，例如 "7 days ago" */
  since?: string;
  /** 只看改过这个文件或目录的提交 */
  path?: string;
  /** path 是单个文件时，跟着重命名往前追 */
  follow?: boolean;
  /** 配合 path：只看改过文件里这几行的提交 */
  lines?: { start: number; end: number };
  maxCount: number;
  /** 没指定分支时，是否显示所有分支和 tag */
  allBranches: boolean;
}

/** 读取提交历史（不含图布局）。hasMore 表示还有更早的提交没取 */
export async function getLog(git: GitRunner, options: LogOptions): Promise<{ commits: RawCommit[]; hasMore: boolean }> {
  const headHash = (await git.tryRun(['rev-parse', '--verify', '-q', 'HEAD']))?.trim();
  // 新仓库还没有任何提交
  if (!headHash) return { commits: [], hasMore: false };

  const format = `--format=${['%H', '%h', '%s', '%an', '%ae', '%ct', '%P', '%D'].join('%x1f')}%x1e`;
  const args = ['log', '--date-order', '--decorate=full', format];

  const searchedHash = options.search ? await resolveCommitHash(git, options.search) : undefined;
  if (searchedHash) {
    args.push('--max-count=1', searchedHash);
  } else {
    // 多取一条，用来判断后面还有没有
    args.push(`--max-count=${options.maxCount + 1}`);
    if (options.author) args.push(`--author=${options.author}`);
    if (options.search) args.push(`--grep=${options.search}`);
    if (options.author || options.search) args.push('--fixed-strings', '--regexp-ignore-case');
    if (options.since) args.push(`--since=${options.since}`);
    if (options.branch) {
      args.push(options.branch);
    } else if (options.allBranches && !options.lines) {
      // 按行追踪只能从一个起点（当前分支）开始，所以那种情况不加这些。
      // 不用 --all：它会把 stash 等内部引用也带进来
      args.push('--branches', '--remotes', '--tags', 'HEAD');
    }
  }
  if (options.path && options.lines) {
    // 按行追踪时不能再另外给路径，路径写在 -L 里；-s 让 git 不输出补丁内容
    args.push(`-L${options.lines.start},${options.lines.end}:${options.path}`, '-s', '--');
  } else {
    if (options.path && options.follow) args.push('--follow');
    args.push('--');
    if (options.path) args.push(options.path);
  }

  const commits = parseLog(await git.run(args), headHash);
  return { commits: commits.slice(0, options.maxCount), hasMore: commits.length > options.maxCount };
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
      const [hash, shortHash, subject, author, authorEmail, timestamp, parents, decoration] = record.split(FIELD);
      return {
        hash,
        shortHash,
        subject,
        author,
        authorEmail,
        timestamp: Number(timestamp),
        parents: parents ? parents.split(' ') : [],
        refs: parseRefs(decoration ?? ''),
        isHead: hash === headHash,
      };
    });
}

/**
 * 解析提交上挂的引用。输入是 `%D` 配合 --decorate=full 的输出，例如：
 * "HEAD -> refs/heads/main, tag: refs/tags/v1.0, refs/remotes/origin/main"
 */
export function parseRefs(decoration: string): RefLabel[] {
  const labels: RefLabel[] = [];
  for (const part of decoration.split(',').map(text => text.trim()).filter(Boolean)) {
    const current = part.startsWith('HEAD -> ');
    const ref = current ? part.slice('HEAD -> '.length) : part.replace(/^tag: /, '');
    if (ref === 'HEAD') {
      // HEAD 没有指向任何分支
      labels.push({ name: 'HEAD', kind: 'head', current: true });
    } else if (ref.startsWith('refs/heads/')) {
      labels.push({ name: ref.slice('refs/heads/'.length), kind: 'branch', current });
    } else if (ref.startsWith('refs/remotes/')) {
      // origin/HEAD 只是指向默认分支的别名，不显示
      if (!ref.endsWith('/HEAD')) labels.push({ name: ref.slice('refs/remotes/'.length), kind: 'remote', current: false });
    } else if (ref.startsWith('refs/tags/')) {
      labels.push({ name: ref.slice('refs/tags/'.length), kind: 'tag', current: false });
    }
  }
  return labels;
}

/** 读取一个提交的详情和改动文件列表。合并提交按第一个父提交对比 */
export async function getCommitDetail(git: GitRunner, hash: string): Promise<CommitDetail> {
  const format = `--format=${['%H', '%s', '%b', '%an', '%ae', '%ct', '%P'].join('%x1f')}`;
  const meta = await git.run(['show', '-s', format, hash, '--']);
  const [commitHash, subject, body, author, authorEmail, timestamp, parentsText] = meta.replace(/\n$/, '').split(FIELD);
  const parents = parentsText ? parentsText.split(' ') : [];

  const files = await getChangedFiles(git, parents[0] ?? EMPTY_TREE, commitHash);
  return {
    hash: commitHash,
    subject,
    body: body.trimEnd(),
    author,
    authorEmail,
    timestamp: Number(timestamp),
    parents,
    files,
    stats: {
      files: files.length,
      insertions: files.reduce((sum, file) => sum + file.insertions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    },
  };
}

/** 列出两个版本之间改动的文件，带增删行数。不传 to 表示和工作区里的文件对比 */
export async function getChangedFiles(git: GitRunner, from: string, to?: string): Promise<ChangedFile[]> {
  const range = to ? [from, to] : [from];
  const [nameStatus, numstat] = await Promise.all([
    git.run(['diff', '--name-status', '-M', '-z', ...range, '--']),
    git.run(['diff', '--numstat', '-M', '-z', ...range, '--']),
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

/** 把一个提交导出成补丁文本（可以用 git am 应用到别的仓库） */
export function getPatch(git: GitRunner, hash: string): Promise<string> {
  return git.run(['format-patch', '-1', '--stdout', hash]);
}

/** 当前用户的名字（git config user.name），没设置则返回 undefined */
export async function getUserName(git: GitRunner): Promise<string | undefined> {
  return (await git.tryRun(['config', 'user.name']))?.trim() || undefined;
}
