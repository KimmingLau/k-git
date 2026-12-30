import * as fs from 'fs/promises';
import * as path from 'path';
import { GitRunner } from './GitRunner';
import { getStatus } from './status';
import { ChangeEntry, ChangeKind, StatusFile } from './types';

type Change = Omit<ChangeEntry, 'included'>;

/** 列出本地改动：工作区和最近一次提交相比有哪些文件变了（不区分是否已暂存） */
export async function getChanges(git: GitRunner): Promise<Change[]> {
  return toChanges(await getStatus(git));
}

/** 把 git status 的结果转成提交面板里的改动列表 */
export function toChanges(files: StatusFile[]): Change[] {
  const changes: Change[] = [];
  for (const file of files) {
    // 暂存了新增、工作区又删掉了：和最近一次提交相比没有变化
    if (file.index === 'A' && file.working === 'D') continue;
    // 未跟踪的目录（路径以 / 结尾）是套在里面的另一个仓库，不是这个仓库的改动
    if (file.index === '?' && file.path.endsWith('/')) continue;
    changes.push({ path: file.path, oldPath: file.oldPath, kind: toKind(file) });
  }
  return changes;
}

function toKind(file: StatusFile): ChangeKind {
  if (file.conflict) return 'conflict';
  if (file.index === '?') return 'untracked';
  if (file.index === 'D' || file.working === 'D') return 'deleted';
  if (file.index === 'R' || file.working === 'R') return 'renamed';
  // working 为 A 是"已登记但内容还没暂存"的新文件
  if (file.index === 'A' || file.working === 'A') return 'added';
  return 'modified';
}

/**
 * 丢弃改动，恢复成最近一次提交的样子。
 * 新增的文件不删，只是变回未跟踪；重命名的文件恢复原名。
 */
export function rollbackChanges(git: GitRunner, changes: Change[]): Promise<void> {
  return git.write(async () => {
    const untrack: string[] = [];
    const restore: string[] = [];
    const removeFromDisk: string[] = [];
    for (const change of changes) {
      if (change.kind === 'untracked') continue;
      if (change.kind === 'added') {
        untrack.push(change.path);
      } else if (change.kind === 'renamed' && change.oldPath) {
        untrack.push(change.path);
        removeFromDisk.push(change.path);
        restore.push(change.oldPath);
      } else {
        restore.push(change.path);
      }
    }
    if (untrack.length > 0) {
      await git.run(['--literal-pathspecs', 'rm', '--cached', '-q', '-f', '--ignore-unmatch', '--', ...untrack]);
    }
    if (restore.length > 0) {
      await git.run(['--literal-pathspecs', 'checkout', 'HEAD', '--', ...restore]);
    }
    await Promise.all(removeFromDisk.map(filePath => fs.rm(path.join(git.cwd, filePath), { force: true })));
  });
}

/** 从磁盘删除文件（用于未跟踪的文件） */
export async function deleteFiles(git: GitRunner, paths: string[]): Promise<void> {
  await Promise.all(paths.map(filePath => fs.rm(path.join(git.cwd, filePath), { force: true })));
}

/** 把文件加进仓库根目录的 .gitignore */
export async function ignoreFiles(git: GitRunner, paths: string[]): Promise<void> {
  const ignoreFile = path.join(git.cwd, '.gitignore');
  const existing = await fs.readFile(ignoreFile, 'utf8').catch(() => '');
  const separator = existing === '' || existing.endsWith('\n') ? '' : '\n';
  // 开头的 / 表示只匹配这个确切位置的文件
  const lines = paths.map(filePath => `/${filePath}`).join('\n');
  await fs.writeFile(ignoreFile, `${existing}${separator}${lines}\n`, 'utf8');
}
