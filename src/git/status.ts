import { GitRunner } from './GitRunner';
import { FileStatus, StatusFile } from './types';

/** 读取工作区状态：改动、已暂存、未跟踪、冲突的文件 */
export async function getStatus(git: GitRunner): Promise<StatusFile[]> {
  const output = await git.run(['status', '--porcelain=v1', '-z', '-uall'], {
    // 只读查询不去抢 index.lock，避免和用户在命令行里的操作打架
    env: { GIT_OPTIONAL_LOCKS: '0' },
  });
  return parseStatus(output);
}

/**
 * 解析 `git status --porcelain=v1 -z` 的输出。
 * 每条记录是 "XY 路径"，以 NUL 结尾；重命名和复制后面多跟一条原路径。
 */
export function parseStatus(output: string): StatusFile[] {
  const tokens = output.split('\0');
  const files: StatusFile[] = [];
  for (let position = 0; position < tokens.length; position++) {
    const entry = tokens[position];
    if (entry.length < 4) continue;
    const index = entry[0] as FileStatus;
    const working = entry[1] as FileStatus;
    const file: StatusFile = {
      path: entry.slice(3),
      staged: false,
      unstaged: false,
      conflict: isConflict(index, working),
      index,
      working,
    };
    if (index === 'R' || index === 'C' || working === 'R' || working === 'C') {
      file.oldPath = tokens[++position];
    }
    file.staged = !file.conflict && index !== ' ' && index !== '?';
    file.unstaged = !file.conflict && working !== ' ';
    files.push(file);
  }
  return files;
}

/** 冲突状态码：UU、AA、DD、AU、UA、DU、UD */
function isConflict(index: FileStatus, working: FileStatus): boolean {
  return index === 'U' || working === 'U'
    || (index === 'A' && working === 'A')
    || (index === 'D' && working === 'D');
}

/** 列出还有冲突没解决的文件 */
export async function getConflictedFiles(git: GitRunner): Promise<string[]> {
  const output = await git.run(['diff', '--name-only', '--diff-filter=U', '-z']);
  return output.split('\0').filter(Boolean);
}
