const pad = (value: number) => String(value).padStart(2, '0');

/** 列表里的短时间：今天只显示时分，今年显示月日时分，更早的显示年月日 */
export function formatShortTime(timestamp: number, now = new Date()): string {
  const date = new Date(timestamp * 1000);
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.toDateString() === now.toDateString()) return time;
  const monthDay = `${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
  return date.getFullYear() === now.getFullYear() ? `${monthDay} ${time}` : `${date.getFullYear()}/${monthDay}`;
}

/** 详情里的完整时间 */
export function formatFullTime(timestamp: number): string {
  const date = new Date(timestamp * 1000);
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
