import * as fs from 'fs/promises';
import * as path from 'path';
import { GitRunner } from './GitRunner';
import { DiffContent } from './types';

/** 文本文件超过这个大小就不在 diff 里显示，避免界面卡死 */
const MAX_TEXT_BYTES = 1_500_000;
const MAX_IMAGE_BYTES = 5_000_000;

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
};

/** source 以它开头表示"某个提交 对比 工作区"，后面跟提交 hash */
export const COMPARE_PREFIX = 'COMPARE:';

/** diff 的左右两侧：文件内容（文件在那一侧不存在时是 undefined）和各自的版本 */
export interface DiffSides {
  original?: Buffer;
  modified?: Buffer;
  /** 左侧是哪个版本（HEAD 或提交号）；没有左侧版本时是 undefined */
  originalRef?: string;
  /** 右侧是哪个提交；右侧是工作区文件时是 undefined */
  modifiedRef?: string;
}

/**
 * 读取 diff 两侧的文件内容。
 * source 是 LOCAL（最近一次提交 对比 工作区）、UNTRACKED（未跟踪的新文件）、
 * COMPARE:<hash>（该提交 对比 工作区），或一个提交 hash（父提交 对比 该提交）。
 * 重命名的文件要传原路径 oldPath，左侧会读原路径的内容。
 */
export async function readDiffSides(git: GitRunner, source: string, filePath: string, oldPath?: string): Promise<DiffSides> {
  const readWorkingFile = () => fs.readFile(path.join(git.cwd, filePath)).catch(() => undefined);
  if (source === 'UNTRACKED') {
    return { modified: await readWorkingFile() };
  }
  if (source === 'LOCAL') {
    const [original, modified] = await Promise.all([showFile(git, 'HEAD', oldPath ?? filePath), readWorkingFile()]);
    return { original, modified, originalRef: 'HEAD' };
  }
  if (source.startsWith(COMPARE_PREFIX)) {
    const hash = source.slice(COMPARE_PREFIX.length);
    const [original, modified] = await Promise.all([showFile(git, hash, oldPath ?? filePath), readWorkingFile()]);
    return { original, modified, originalRef: hash.slice(0, 7) };
  }
  const parent = (await git.tryRun(['rev-parse', '--verify', '-q', `${source}^1`]))?.trim();
  const [original, modified] = await Promise.all([
    parent ? showFile(git, parent, oldPath ?? filePath) : undefined,
    showFile(git, source, filePath),
  ]);
  return { original, modified, originalRef: parent?.slice(0, 7), modifiedRef: source.slice(0, 7) };
}

/** 读取某个版本里的文件内容；那个版本里没有这个文件时返回 undefined */
async function showFile(git: GitRunner, ref: string, filePath: string): Promise<Buffer | undefined> {
  try {
    return await git.runBuffer(['show', `${ref}:${filePath}`]);
  } catch {
    return undefined;
  }
}

/** 把两侧内容转成界面能显示的形式：文本、图片，或"二进制/太大，不显示" */
export function toDiffContent(filePath: string, original?: Buffer, modified?: Buffer): DiffContent {
  const imageType = IMAGE_TYPES[path.extname(filePath).toLowerCase()];
  const largest = Math.max(original?.length ?? 0, modified?.length ?? 0);
  if (imageType && largest <= MAX_IMAGE_BYTES) {
    const toDataUri = (data?: Buffer) => data && `data:${imageType};base64,${data.toString('base64')}`;
    return { kind: 'image', original: toDataUri(original), modified: toDataUri(modified) };
  }
  if (isBinary(original) || isBinary(modified)) return { kind: 'binary' };
  if (largest > MAX_TEXT_BYTES) return { kind: 'tooLarge' };
  const content: DiffContent = { kind: 'text', original: original?.toString('utf8') ?? '', modified: modified?.toString('utf8') ?? '' };
  if (!original && modified) content.onlySide = 'modified';
  if (original && !modified) content.onlySide = 'original';
  return content;
}

/** 和 git 一样的判断方法：开头一段里有 NUL 字节就当作二进制文件 */
function isBinary(data?: Buffer): boolean {
  return data !== undefined && data.subarray(0, 8000).includes(0);
}
