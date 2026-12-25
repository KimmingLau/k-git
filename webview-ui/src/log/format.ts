import { t } from '../shared/i18n';

const pad = (value: number) => String(value).padStart(2, '0');

/** 列表里的短时间：今天只显示时分，今年显示月日时分，更早的显示年月日 */
export function formatShortTime(timestamp: number, now = new Date()): string {
  const date = new Date(timestamp * 1000);
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.toDateString() === now.toDateString()) return time;
  const monthDay = `${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
  return date.getFullYear() === now.getFullYear() ? `${monthDay} ${time}` : `${date.getFullYear()}/${monthDay}`;
}

/** 相对时间："刚刚"、"5 分钟前"、"3 天前"；超过一个月就显示具体日期 */
export function formatRelativeTime(timestamp: number, now = new Date()): string {
  const minutes = Math.floor((now.getTime() / 1000 - timestamp) / 60);
  if (minutes < 1) return t('just now');
  if (minutes < 60) return t('{0} min ago', minutes);
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('{0} h ago', hours);
  const days = Math.floor(hours / 24);
  return days <= 30 ? t('{0} d ago', days) : formatShortTime(timestamp, now);
}

/** 详情里的完整时间 */
export function formatFullTime(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
