/** 把文本拆成行，每一行带着自己的换行符。这样"文件末尾有没有换行"也能当作普通改动处理 */
export function splitLines(content: string): string[] {
  return content.match(/[^\n]*\n|[^\n]+/g) ?? [];
}

/** 字符编码里这一段是代理对专用的，不能拿来代表一行 */
const SURROGATE_START = 0xd800;
const SURROGATE_END = 0xdfff;
const MAX_CODE = 0xffff;

/**
 * 给每种不同的行分配一个字符，把多行文本变成一个字符串，这样字符级的 diff 就能用来按行比较。
 * codes 记录已经分配过的字符，要比较的几段文本必须共用同一个。
 * 不同的行太多、字符不够用时返回 undefined。
 */
export function encodeLines(lines: string[], codes: Map<string, number>): string | undefined {
  const characters: string[] = [];
  for (const line of lines) {
    let code = codes.get(line);
    if (code === undefined) {
      code = codes.size + 1;
      if (code >= SURROGATE_START) code += SURROGATE_END - SURROGATE_START + 1;
      if (code > MAX_CODE) return undefined;
      codes.set(line, code);
    }
    characters.push(String.fromCharCode(code));
  }
  return characters.join('');
}
