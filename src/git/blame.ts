import { GitRunner } from './GitRunner';
import { BlameLine } from './types';

/** git 用全 0 的提交号表示"这一行还没提交" */
const NOT_COMMITTED = /^0{40}$/;

/**
 * 查出文件每一行最后是哪个提交改的，返回的数组和文件的行一一对应。
 * revision：看文件在某个版本时的情况。contents：按这段内容来标注（编辑器里还没保存的内容）。
 */
export async function getBlame(
  git: GitRunner, filePath: string, options: { revision?: string; contents?: string } = {},
): Promise<BlameLine[]> {
  const args = ['blame', '--porcelain'];
  if (options.revision) args.push(options.revision);
  else if (options.contents !== undefined) args.push('--contents', '-');
  args.push('--', filePath);
  try {
    return parseBlame(await git.run(args, { input: options.revision ? undefined : options.contents }));
  } catch (error) {
    // 从没提交过的新文件 git 查不了；有内容的话每一行都算"还没提交"
    if (options.contents === undefined || options.revision) throw error;
    const lineCount = options.contents.split('\n').length - (options.contents.endsWith('\n') ? 1 : 0);
    return Array.from({ length: lineCount }, () => ({ author: '', timestamp: 0, summary: '' }));
  }
}

/**
 * 解析 `git blame --porcelain` 的输出。
 * 每一行代码对应一段：先是 "<提交号> <原行号> <现行号>"，这个提交第一次出现时后面跟着作者等信息，
 * 最后是以制表符开头的代码内容。
 */
export function parseBlame(output: string): BlameLine[] {
  const commits = new Map<string, Record<string, string>>();
  const lines: BlameLine[] = [];
  let currentHash = '';
  for (const text of output.split('\n')) {
    if (text.startsWith('\t')) {
      const info = commits.get(currentHash) ?? {};
      const previous = info.previous?.match(/^([0-9a-f]{40}) (.+)$/);
      lines.push({
        hash: NOT_COMMITTED.test(currentHash) ? undefined : currentHash,
        author: info.author ?? '',
        timestamp: Number(info['author-time'] ?? 0),
        summary: info.summary ?? '',
        previous: previous ? { hash: previous[1], path: previous[2] } : undefined,
      });
      continue;
    }
    const header = text.match(/^([0-9a-f]{40}) \d+ \d+/);
    if (header) {
      currentHash = header[1];
      if (!commits.has(currentHash)) commits.set(currentHash, {});
      continue;
    }
    const separator = text.indexOf(' ');
    if (separator > 0) commits.get(currentHash)![text.slice(0, separator)] = text.slice(separator + 1);
  }
  return lines;
}

/** 读出文件在某个版本时的内容 */
export function getFileAtRevision(git: GitRunner, revision: string, filePath: string): Promise<string> {
  return git.run(['show', `${revision}:${filePath}`]);
}
