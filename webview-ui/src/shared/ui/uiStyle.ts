import React, { useLayoutEffect, useSyncExternalStore } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { onMessage } from '../vscodeApi';

/** 从 tokens.css 读出当前风格的行高（像素） */
function readRowHeight(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--kg-row-height'));
}

let rowHeight = readRowHeight();

// 打开页面时的风格由扩展写在 <html data-style> 上；之后用户改了设置，在这里换过去
onMessage(message => {
  if (message.type !== 'setUiStyle') return;
  document.documentElement.dataset.style = message.style;
  rowHeight = readRowHeight();
});

interface RowVirtualizerOptions {
  count: number;
  scrollRef: React.RefObject<HTMLDivElement>;
  /** 可见范围外多渲染几行 */
  overscan: number;
}

/** 只渲染看得见的行的长列表。行高跟着界面风格走，换风格后重新计算每一行的位置 */
export function useRowVirtualizer({ count, scrollRef, overscan }: RowVirtualizerOptions) {
  const currentRowHeight = useSyncExternalStore(onMessage, () => rowHeight);
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => currentRowHeight,
    overscan,
  });
  useLayoutEffect(() => virtualizer.measure(), [virtualizer, currentRowHeight]);
  return virtualizer;
}
