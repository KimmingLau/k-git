import { Change, diff, DiffConfig } from '@codemirror/merge';
import { encodeLines, splitLines } from '../shared/lineCodes';

/** 按行比较的上限：改动的行多到这个程度就改用粗略的比较，避免整个文件重写时界面卡住 */
const LINE_SCAN_LIMIT = 2000;
/** 按字符比较的上限，和 CodeMirror 的默认值一样 */
const CHARACTER_SCAN_LIMIT = 500;

/** 每一行开头的字符位置，最后多一项是文本的总长度 */
function lineOffsets(lines: string[]): number[] {
  const offsets = [0];
  for (const line of lines) offsets.push(offsets[offsets.length - 1] + line.length);
  return offsets;
}

/**
 * 新增或删除的几行以空行开头、后面紧跟的又是空行时，把这处改动往后挪过空行。
 * 例如在空行旁边再加一个空行，说成"加在前面"还是"加在后面"都对，但 CodeMirror 遇到前一种说法
 * 会把改动块的起点多算一行，块变成空的，按块提交和撤销就会出错。
 * limit 是后面没改动的行到哪一行为止（原文件的行号）。
 */
function moveAfterBlankLines(lineChange: Change, originalLines: string[], modifiedLines: string[], limit: number): Change {
  const isInsertion = lineChange.fromA === lineChange.toA;
  const isDeletion = lineChange.fromB === lineChange.toB;
  if (!isInsertion && !isDeletion) return lineChange;
  const lines = isInsertion ? modifiedLines : originalLines;
  const start = isInsertion ? lineChange.fromB : lineChange.fromA;
  const end = isInsertion ? lineChange.toB : lineChange.toA;
  let moved = 0;
  while (lineChange.toA + moved < limit && lines[start + moved] === '\n' && lines[end + moved] === '\n') moved++;
  return new Change(lineChange.fromA + moved, lineChange.toA + moved, lineChange.fromB + moved, lineChange.toB + moved);
}

/**
 * 先按行比较，找出改动的行；再只在这些行里按字符比较，找出具体改了哪几个字。
 * 直接按字符比较整个文件的话，改动分散在大文件里时会被合成一整块，没改的行也会被标成改过。
 */
export function lineFirstDiff(original: string, modified: string): readonly Change[] {
  const originalLines = splitLines(original);
  const modifiedLines = splitLines(modified);
  const codes = new Map<string, number>();
  const originalCodes = encodeLines(originalLines, codes);
  const modifiedCodes = encodeLines(modifiedLines, codes);
  if (originalCodes === undefined || modifiedCodes === undefined) {
    return diff(original, modified, { scanLimit: CHARACTER_SCAN_LIMIT });
  }

  const originalOffsets = lineOffsets(originalLines);
  const modifiedOffsets = lineOffsets(modifiedLines);
  const lineChanges = diff(originalCodes, modifiedCodes, { scanLimit: LINE_SCAN_LIMIT });
  return lineChanges.flatMap((unmovedChange, index) => {
    const limit = index + 1 < lineChanges.length ? lineChanges[index + 1].fromA : originalLines.length;
    const lineChange = moveAfterBlankLines(unmovedChange, originalLines, modifiedLines, limit);
    const fromA = originalOffsets[lineChange.fromA];
    const toA = originalOffsets[lineChange.toA];
    const fromB = modifiedOffsets[lineChange.fromB];
    const toB = modifiedOffsets[lineChange.toB];
    // 纯新增或纯删除：整行都是改动，不用再比字符
    if (fromA === toA || fromB === toB) return [new Change(fromA, toA, fromB, toB)];
    return diff(original.slice(fromA, toA), modified.slice(fromB, toB), { scanLimit: CHARACTER_SCAN_LIMIT })
      .map(change => new Change(change.fromA + fromA, change.toA + fromA, change.fromB + fromB, change.toB + fromB));
  });
}

/** diff 面板统一用这个配置；计算改动块的地方都要传它，否则和界面上显示的块对不上 */
export const diffConfig: DiffConfig = { override: lineFirstDiff };
