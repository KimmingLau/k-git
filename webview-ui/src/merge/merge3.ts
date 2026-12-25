import { diff } from '@codemirror/merge';

/**
 * 一处改动的类型：
 * ours 只有我方改了；theirs 只有对方改了；both 两边改成了一样的内容；conflict 两边改得不一样。
 */
export type RegionKind = 'ours' | 'theirs' | 'both' | 'conflict';

/** 三方比较得到的一处改动，记录它在三个版本里各占哪些行（行号从 0 开始，end 不包含） */
export interface Region {
  kind: RegionKind;
  baseStart: number;
  baseEnd: number;
  oursStart: number;
  oursEnd: number;
  theirsStart: number;
  theirsEnd: number;
}

/** 某一边相对共同祖先的一处改动 */
interface LineChange {
  baseStart: number;
  baseEnd: number;
  sideStart: number;
  sideEnd: number;
}

/** 把文本拆成行，每一行带着自己的换行符。这样"文件末尾有没有换行"也能当作普通改动处理 */
export function splitLines(content: string): string[] {
  return content.match(/[^\n]*\n|[^\n]+/g) ?? [];
}

export function joinLines(lines: string[]): string {
  return lines.join('');
}

/** 字符编码里这一段是代理对专用的，不能拿来代表一行 */
const SURROGATE_START = 0xd800;
const SURROGATE_END = 0xdfff;
const MAX_CODE = 0xffff;

/**
 * 按行比较两段文本。
 * 做法：给每种不同的行分配一个字符，把整段文本变成一个字符串，再用字符级的 diff 比较。
 */
function diffLines(base: string[], side: string[], codes: Map<string, number>): LineChange[] {
  const encode = (lines: string[]) => lines.map(line => {
    let code = codes.get(line);
    if (code === undefined) {
      code = codes.size + 1;
      if (code >= SURROGATE_START) code += SURROGATE_END - SURROGATE_START + 1;
      if (code > MAX_CODE) throw new Error('File has too many different lines to merge');
      codes.set(line, code);
    }
    return String.fromCharCode(code);
  }).join('');
  return diff(encode(base), encode(side)).map(change => ({
    baseStart: change.fromA, baseEnd: change.toA, sideStart: change.fromB, sideEnd: change.toB,
  }));
}

function sameLines(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((line, index) => line === right[index]);
}

/**
 * 三方比较：把我方和对方相对共同祖先的改动合在一起看。
 * 两边的改动重叠或紧挨着时并成一处；并成一处后两边内容不一样就是冲突。
 */
export function diff3(base: string, ours: string, theirs: string): Region[] {
  const baseLines = splitLines(base);
  const oursLines = splitLines(ours);
  const theirsLines = splitLines(theirs);
  const codes = new Map<string, number>();
  const oursChanges = diffLines(baseLines, oursLines, codes);
  const theirsChanges = diffLines(baseLines, theirsLines, codes);

  const regions: Region[] = [];
  let oursIndex = 0;
  let theirsIndex = 0;
  // 到目前为止，这一边的行号比共同祖先的行号多出多少
  let oursShift = 0;
  let theirsShift = 0;

  while (oursIndex < oursChanges.length || theirsIndex < theirsChanges.length) {
    const nextOurs = oursChanges[oursIndex];
    const nextTheirs = theirsChanges[theirsIndex];
    const first = !nextTheirs || (nextOurs && nextOurs.baseStart <= nextTheirs.baseStart) ? nextOurs : nextTheirs;
    const baseStart = first.baseStart;
    let baseEnd = first.baseEnd;
    const oursStart = baseStart + oursShift;
    const theirsStart = baseStart + theirsShift;
    let oursChanged = false;
    let theirsChanged = false;

    // 把和当前范围重叠或紧挨着的改动都并进来
    for (;;) {
      const oursChange = oursChanges[oursIndex];
      const theirsChange = theirsChanges[theirsIndex];
      if (oursChange && oursChange.baseStart <= baseEnd) {
        baseEnd = Math.max(baseEnd, oursChange.baseEnd);
        oursShift += (oursChange.sideEnd - oursChange.sideStart) - (oursChange.baseEnd - oursChange.baseStart);
        oursChanged = true;
        oursIndex++;
      } else if (theirsChange && theirsChange.baseStart <= baseEnd) {
        baseEnd = Math.max(baseEnd, theirsChange.baseEnd);
        theirsShift += (theirsChange.sideEnd - theirsChange.sideStart) - (theirsChange.baseEnd - theirsChange.baseStart);
        theirsChanged = true;
        theirsIndex++;
      } else {
        break;
      }
    }

    const oursEnd = baseEnd + oursShift;
    const theirsEnd = baseEnd + theirsShift;
    let kind: RegionKind;
    if (oursChanged && theirsChanged) {
      kind = sameLines(oursLines.slice(oursStart, oursEnd), theirsLines.slice(theirsStart, theirsEnd)) ? 'both' : 'conflict';
    } else {
      kind = oursChanged ? 'ours' : 'theirs';
    }
    regions.push({ kind, baseStart, baseEnd, oursStart, oursEnd, theirsStart, theirsEnd });
  }
  return regions;
}

/** 字符范围，to 不包含 */
export interface CharRange {
  from: number;
  to: number;
}

/**
 * 合并的起点：共同祖先的内容加上所有没有冲突的改动；冲突的地方先保持共同祖先的内容。
 * 同时返回每处改动在这段文本里占的字符范围（和 regions 一一对应）。
 */
export function initialResult(base: string, ours: string, theirs: string, regions: Region[]): { content: string; ranges: CharRange[] } {
  const baseLines = splitLines(base);
  const oursLines = splitLines(ours);
  const theirsLines = splitLines(theirs);
  const ranges: CharRange[] = [];
  let content = '';
  let nextBaseLine = 0;
  for (const region of regions) {
    content += joinLines(baseLines.slice(nextBaseLine, region.baseStart));
    const from = content.length;
    if (region.kind === 'conflict') content += joinLines(baseLines.slice(region.baseStart, region.baseEnd));
    else if (region.kind === 'theirs') content += joinLines(theirsLines.slice(region.theirsStart, region.theirsEnd));
    else content += joinLines(oursLines.slice(region.oursStart, region.oursEnd));
    ranges.push({ from, to: content.length });
    nextBaseLine = region.baseEnd;
  }
  content += joinLines(baseLines.slice(nextBaseLine));
  return { content, ranges };
}
