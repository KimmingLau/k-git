import { setLocale, t } from '../../../src/i18n';

// 页面语言由扩展写在 <html lang> 上
setLocale(document.documentElement.lang || 'en');

export { t };
