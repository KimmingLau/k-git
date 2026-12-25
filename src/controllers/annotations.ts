import { BlameLine } from '../git/types';

/** 标注里作者名最多显示多宽（按英文字符算） */
const MAX_AUTHOR_WIDTH = 16;
/** 新旧程度分几级：0 最新 */
export const AGE_LEVELS = 5;

/** 编辑器里一行代码旁边显示的标注 */
export interface AnnotationLine {
  /** 显示的文字："日期 作者"，所有行一样宽 */
  text: string;
  /** 对应的提交；还没提交的行是 undefined */
  hash?: string;
  /** 新旧程度，0 最新，数字越大越旧。用来决定底色深浅 */
  ageLevel: number;
}

/** 这个字符在等宽字体里是不是占两格（中日韩文字、全角符号、表情） */
function isWide(codePoint: number): boolean {
  return (codePoint >= 0x1100 && codePoint <= 0x115f)
    || (codePoint >= 0x2e80 && codePoint <= 0xa4cf)
    || (codePoint >= 0xac00 && codePoint <= 0xd7a3)
    || (codePoint >= 0xf900 && codePoint <= 0xfaff)
    || (codePoint >= 0xfe30 && codePoint <= 0xfe4f)
    || (codePoint >= 0xff00 && codePoint <= 0xff60)
    || (codePoint >= 0xffe0 && codePoint <= 0xffe6)
    || codePoint >= 0x1f300;
}

/** 文字显示出来占多宽：中文等宽字符算 2，其他算 1 */
export function displayWidth(text: string): number {
  let width = 0;
  for (const character of text) width += isWide(character.codePointAt(0)!) ? 2 : 1;
  return width;
}

/** 把文字截到指定宽度以内，截断时末尾加省略号 */
function fitWidth(text: string, maxWidth: number): string {
  if (displayWidth(text) <= maxWidth) return text;
  let result = '';
  for (const character of text) {
    if (displayWidth(result + character) > maxWidth - 1) break;
    result += character;
  }
  return `${result}…`;
}

function formatDate(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
}

/**
 * 把 blame 结果变成每行要显示的标注。
 * 新旧程度按这个文件里出现的提交时间排名来分级，而不是按距今多久，这样老文件里也能看出谁新谁旧。
 */
export function formatAnnotations(lines: BlameLine[], notCommittedLabel: string): AnnotationLine[] {
  const texts = lines.map(line => (line.hash ? `${formatDate(line.timestamp)} ${fitWidth(line.author, MAX_AUTHOR_WIDTH)}` : notCommittedLabel));
  const width = Math.max(0, ...texts.map(displayWidth));
  // 提交时间从新到旧排名
  const times = [...new Set(lines.filter(line => line.hash).map(line => line.timestamp))].sort((left, right) => right - left);
  return lines.map((line, index) => ({
    // 用不换行空格补齐，普通空格在编辑器里会被压缩掉
    text: texts[index] + '\u00a0'.repeat(width - displayWidth(texts[index])),
    hash: line.hash,
    ageLevel: line.hash && times.length > 1
      ? Math.min(AGE_LEVELS - 1, Math.floor(times.indexOf(line.timestamp) * AGE_LEVELS / times.length))
      : 0,
  }));
}
