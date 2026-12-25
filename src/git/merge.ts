import * as fs from 'fs';
import * as path from 'path';
import { getCurrentBranch } from './branches';
import { GitRunner } from './GitRunner';
import { MergeConflict } from './types';

/** 冲突的哪一边：ours 是当前所在的这一边，theirs 是被合并进来的那一边 */
export type ConflictSide = 'ours' | 'theirs';

/** 读取一个冲突文件的三个版本，以及两边各叫什么名字 */
export async function getMergeConflict(git: GitRunner, filePath: string): Promise<MergeConflict> {
  // 从 git 暂存区读三个版本：1=共同祖先，2=当前这一边，3=被合并进来的那一边。
  // 不读磁盘上的文件，因为它可能已经被别的工具改过。某一边没有这个文件时读不到。
  const readStage = (stage: number) => git.runBuffer(['show', `:${stage}:${filePath}`]).catch(() => undefined);
  const [base, ours, theirs, labels] = await Promise.all([readStage(1), readStage(2), readStage(3), getConflictLabels(git)]);
  const texts = [base, ours, theirs].map(content => (content ? decodeText(content) : ''));
  const unsupported = texts.some(text => text === undefined);
  return {
    path: filePath,
    base: unsupported ? '' : texts[0]!,
    ours: unsupported ? '' : texts[1]!,
    theirs: unsupported ? '' : texts[2]!,
    oursLabel: labels.ours,
    theirsLabel: labels.theirs,
    oursDeleted: ours === undefined,
    theirsDeleted: theirs === undefined,
    unsupported,
  };
}

/** 按 UTF-8 解码并把换行统一成 \n。二进制内容或不是 UTF-8 编码时返回 undefined */
function decodeText(content: Buffer): string | undefined {
  if (content.includes(0)) return undefined;
  try {
    // ignoreBOM 让文件开头的 BOM 留在文本里，写回去时不会丢
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content).replace(/\r\n/g, '\n');
  } catch {
    return undefined;
  }
}

/**
 * 冲突两边的名字，显示给用户看。
 * 合并：当前分支 和 被合并的分支。变基、cherry-pick、revert：HEAD 和 正在处理的那个提交。
 */
export async function getConflictLabels(git: GitRunner): Promise<{ ours: string; theirs: string }> {
  const gitDir = path.resolve(git.cwd, (await git.run(['rev-parse', '--git-dir'])).trim());
  const pendingCommit = ['REBASE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].find(name => fs.existsSync(path.join(gitDir, name)));
  const [branch, theirs] = await Promise.all([
    getCurrentBranch(git),
    pendingCommit
      ? git.run(['log', '-1', '--format=%h %s', pendingCommit]).then(output => output.trim())
      : getIncomingBranchName(gitDir),
  ]);
  return { ours: branch ?? 'HEAD', theirs };
}

/** 合并进行中时 git 准备好的提交说明（去掉 # 开头的注释行）；没有则返回 undefined */
export async function getMergeMessage(gitDir: string): Promise<string | undefined> {
  const message = await fs.promises.readFile(path.join(gitDir, 'MERGE_MSG'), 'utf8').catch(() => '');
  return message.split(/\r?\n/).filter(line => !line.startsWith('#')).join('\n').trim() || undefined;
}

/** 从合并说明里取出被合并进来的分支名，取不到就叫 incoming */
async function getIncomingBranchName(gitDir: string): Promise<string> {
  const message = await fs.promises.readFile(path.join(gitDir, 'MERGE_MSG'), 'utf8').catch(() => '');
  return message.match(/Merge (?:remote-tracking )?branch '([^']+)'/)?.[1] ?? 'incoming';
}

/**
 * 把合并结果写回文件。
 * 结果文本用的是 LF 换行；如果当前这一边的文件原本是 CRLF，写回时保持 CRLF。
 */
export async function saveMergeResult(git: GitRunner, filePath: string, content: string): Promise<void> {
  const ours = await git.tryRun(['show', `:2:${filePath}`]);
  const usesCrlf = ours !== undefined && ours.includes('\r\n');
  const normalized = content.replace(/\r\n/g, '\n');
  await fs.promises.writeFile(path.join(git.cwd, filePath), usesCrlf ? normalized.replace(/\n/g, '\r\n') : normalized, 'utf8');
}

/** 把文件标记为冲突已解决 */
export function markResolved(git: GitRunner, filePath: string): Promise<string> {
  return git.write(() => git.run(['add', '--', filePath]));
}

/**
 * 整个文件直接用某一边的版本，并标记为已解决。
 * 那一边把文件删了的话，就把文件删除。
 */
export function acceptSide(git: GitRunner, filePaths: string[], side: ConflictSide): Promise<void> {
  return git.write(async () => {
    const stage = side === 'ours' ? '2' : '3';
    // 输出的每一项是 "<权限> <对象> <版本号>\t<路径>"，从中找出这一边还存在的文件
    const unmerged = await git.run(['--literal-pathspecs', 'ls-files', '--unmerged', '-z', '--', ...filePaths]);
    const existing = new Set(unmerged.split('\0')
      .map(entry => entry.split('\t'))
      .filter(([info]) => info?.split(' ')[2] === stage)
      .map(([, entryPath]) => entryPath));
    const kept = filePaths.filter(filePath => existing.has(filePath));
    const deleted = filePaths.filter(filePath => !existing.has(filePath));
    if (kept.length > 0) {
      await git.run(['--literal-pathspecs', 'checkout', `--${side}`, '--', ...kept]);
      await git.run(['--literal-pathspecs', 'add', '--', ...kept]);
    }
    if (deleted.length > 0) {
      await git.run(['--literal-pathspecs', 'rm', '--quiet', '--', ...deleted]);
    }
  });
}
