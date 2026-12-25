import { zhCn } from './i18n.zh-cn';

/** 当前语言的翻译表；英文不需要翻译表，直接用原文 */
let dictionary: Record<string, string> | undefined;

/** 设置界面语言。传入 VSCode 的语言代码，例如 en、zh-cn */
export function setLocale(locale: string): void {
  dictionary = locale.toLowerCase().startsWith('zh') ? zhCn : undefined;
}

/**
 * 翻译一段界面文字。原文用英文写，{0} {1} 是占位符。
 * 例：t('Merged {0}', branch)
 */
export function t(text: string, ...values: Array<string | number>): string {
  const template = dictionary?.[text] ?? text;
  return template.replace(/\{(\d+)\}/g, (_match, position) => String(values[Number(position)]));
}
