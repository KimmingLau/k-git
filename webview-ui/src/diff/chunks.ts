import { Chunk } from '@codemirror/merge';
import { Text } from '@codemirror/state';

/** 一个改动块，以及它在两侧占的行（行号从 1 开始，end 不包含） */
export interface ChunkInfo {
  /** 标识：由两侧的内容决定，文件其他地方改了也不会变 */
  key: string;
  chunk: Chunk;
  originalStart: number;
  originalEnd: number;
  modifiedStart: number;
  modifiedEnd: number;
}

/** 把字符位置的范围换算成行号范围 */
function lineRange(doc: Text, from: number, to: number): [number, number] {
  // 位置可能落在文档末尾之后（最后一行没有换行符时），那代表"最后一行之后"
  const lineAt = (position: number) => (position > doc.length ? doc.lines + 1 : doc.lineAt(position).number);
  const start = lineAt(from);
  return [start, from === to ? start : lineAt(to)];
}

function lines(doc: Text, start: number, end: number): string[] {
  const result: string[] = [];
  for (let number = start; number < end; number++) result.push(doc.line(number).text);
  return result;
}

/** 给每个改动块算出行范围和标识。内容完全相同的块用 #序号 区分 */
export function describeChunks(original: Text, modified: Text, chunks: readonly Chunk[]): ChunkInfo[] {
  const seen = new Map<string, number>();
  return chunks.map(chunk => {
    const [originalStart, originalEnd] = lineRange(original, chunk.fromA, chunk.toA);
    const [modifiedStart, modifiedEnd] = lineRange(modified, chunk.fromB, chunk.toB);
    const content = `${lines(original, originalStart, originalEnd).join('\n')}\u0000${lines(modified, modifiedStart, modifiedEnd).join('\n')}`;
    const occurrence = seen.get(content) ?? 0;
    seen.set(content, occurrence + 1);
    return { key: `${content}#${occurrence}`, chunk, originalStart, originalEnd, modifiedStart, modifiedEnd };
  });
}

/**
 * 算出"只提交勾选的改动块"时文件应有的内容：
 * 勾选的块用修改后的内容，没勾选的块保持原来的内容，其余部分不变。
 */
export function applySelection(original: Text, modified: Text, infos: ChunkInfo[], isExcluded: (key: string) => boolean): string {
  const result: string[] = [];
  let nextModifiedLine = 1;
  for (const info of infos) {
    result.push(...lines(modified, nextModifiedLine, info.modifiedStart));
    result.push(...(isExcluded(info.key)
      ? lines(original, info.originalStart, info.originalEnd)
      : lines(modified, info.modifiedStart, info.modifiedEnd)));
    nextModifiedLine = info.modifiedEnd;
  }
  result.push(...lines(modified, nextModifiedLine, modified.lines + 1));
  return result.join('\n');
}

/**
 * 从光标位置出发，上一处或下一处改动的起始位置；已经是最前或最后一处时返回 undefined。
 * 光标在某处改动里（含首尾）时，这一处算"当前"，不会被返回。
 */
export function adjacentChunkStart(
  chunks: readonly Chunk[], cursor: number, documentLength: number, direction: 'prev' | 'next',
): number | undefined {
  // 文件末尾的改动位置可能超出文档长度，光标到不了那里，要先收回来
  const ranges = chunks.map(chunk => ({ from: Math.min(chunk.fromB, documentLength), to: Math.min(chunk.toB, documentLength) }));
  return direction === 'next'
    ? ranges.find(range => range.from > cursor)?.from
    : ranges.filter(range => range.to < cursor).pop()?.from;
}

/** 按 CodeMirror 的规则把文本拆成行 */
export function toText(content: string): Text {
  return Text.of(content.split(/\r\n|\r|\n/));
}
