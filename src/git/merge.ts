import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { getCurrentBranch } from './branches';
import { GitRunner } from './GitRunner';
import { MergeConflict } from './types';

/** 读取一个冲突文件的三个版本，并生成带冲突标记的合并文本 */
export async function getMergeConflict(git: GitRunner, filePath: string): Promise<MergeConflict> {
  // 从 git 暂存区读三个版本：1=共同祖先，2=当前分支，3=被合并的分支。
  // 不读磁盘上的文件，因为它可能已经被别的工具改过。
  const [base, ours, theirs, currentBranch, theirsBranch] = await Promise.all([
    git.tryRun(['show', `:1:${filePath}`]),
    git.tryRun(['show', `:2:${filePath}`]),
    git.tryRun(['show', `:3:${filePath}`]),
    getCurrentBranch(git),
    getIncomingBranchName(git),
  ]);

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kgit-merge-'));
  try {
    const oursFile = path.join(tempDir, 'ours');
    const baseFile = path.join(tempDir, 'base');
    const theirsFile = path.join(tempDir, 'theirs');
    await Promise.all([
      fs.writeFile(oursFile, ours ?? ''),
      fs.writeFile(baseFile, base ?? ''),
      fs.writeFile(theirsFile, theirs ?? ''),
    ]);
    // merge-file 的退出码是冲突块的数量，不是错误
    const raw = await git.run([
      'merge-file', '--stdout',
      '-L', currentBranch ?? 'HEAD', '-L', 'base', '-L', theirsBranch,
      oursFile, baseFile, theirsFile,
    ], { ignoreExitCode: true });
    return { path: filePath, ours: ours ?? '', base: base ?? '', theirs: theirs ?? '', raw };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

/** 从合并说明里取出被合并进来的分支名，取不到就叫 incoming */
async function getIncomingBranchName(git: GitRunner): Promise<string> {
  const messagePath = (await git.run(['rev-parse', '--git-path', 'MERGE_MSG'])).trim();
  const message = await fs.readFile(path.resolve(git.cwd, messagePath), 'utf8').catch(() => '');
  return message.match(/Merge (?:remote-tracking )?branch '([^']+)'/)?.[1] ?? 'incoming';
}

/**
 * 把合并结果写回文件并标记为已解决。
 * 结果文本用的是 LF 换行；如果当前分支里这个文件原本是 CRLF，写回时保持 CRLF。
 */
export async function saveMergeResult(git: GitRunner, filePath: string, content: string): Promise<void> {
  const ours = await git.tryRun(['show', `:2:${filePath}`]);
  const usesCrlf = ours !== undefined && ours.includes('\r\n');
  const normalized = content.replace(/\r\n/g, '\n');
  await fs.writeFile(path.join(git.cwd, filePath), usesCrlf ? normalized.replace(/\n/g, '\r\n') : normalized, 'utf8');
}

/** 把文件标记为冲突已解决 */
export function markResolved(git: GitRunner, filePath: string): Promise<string> {
  return git.write(() => git.run(['add', '--', filePath]));
}
