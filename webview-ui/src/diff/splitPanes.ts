import { MergeView } from '@codemirror/merge';
import { EditorView } from '@codemirror/view';

/** 左侧最少占这么多，右侧也一样，避免某一侧被拖没了 */
const MIN_RATIO = 0.1;

/** 分割线左边缘在 dividerLeft 时左侧占的比例。width 是两侧加起来的宽度，不含分割线 */
export function splitRatioAt(dividerLeft: number, left: number, width: number): number {
  return Math.max(MIN_RATIO, Math.min(1 - MIN_RATIO, (dividerLeft - left) / width));
}

/** 让中间的分割线可以左右拖动，双击恢复成各占一半 */
function setUpDivider(mergeView: MergeView, initialRatio: number, onRatioChange: (ratio: number) => void): HTMLElement {
  const leftPane = mergeView.a.dom.parentElement!;
  const rightPane = mergeView.b.dom.parentElement!;
  // 能编辑时中间有一列撤销按钮，直接拿它当分割线；只读时没有，补一条窄的
  let divider = mergeView.dom.querySelector<HTMLElement>('.cm-merge-revert');
  if (!divider) {
    divider = document.createElement('div');
    leftPane.after(divider);
  }
  divider.classList.add('diff-divider');
  const dividerElement = divider;

  const setRatio = (ratio: number) => {
    leftPane.style.flexGrow = String(ratio);
    rightPane.style.flexGrow = String(1 - ratio);
  };
  setRatio(initialRatio);

  dividerElement.addEventListener('pointerdown', event => {
    // 点在撤销按钮上不算拖动
    if (event.button !== 0 || event.target !== dividerElement) return;
    const grabOffset = event.clientX - dividerElement.getBoundingClientRect().left;
    let ratio: number | undefined;
    const onMove = (moveEvent: PointerEvent) => {
      const width = leftPane.offsetWidth + rightPane.offsetWidth;
      ratio = splitRatioAt(moveEvent.clientX - grabOffset, leftPane.getBoundingClientRect().left, width);
      setRatio(ratio);
    };
    const onEnd = () => {
      dividerElement.classList.remove('is-dragging');
      dividerElement.removeEventListener('pointermove', onMove);
      dividerElement.removeEventListener('lostpointercapture', onEnd);
      if (ratio !== undefined) onRatioChange(ratio);
    };
    // 独占鼠标，拖得快、移出面板时也能跟上
    dividerElement.setPointerCapture(event.pointerId);
    dividerElement.classList.add('is-dragging');
    dividerElement.addEventListener('pointermove', onMove);
    dividerElement.addEventListener('lostpointercapture', onEnd);
  });
  dividerElement.addEventListener('dblclick', event => {
    if (event.target !== dividerElement) return;
    setRatio(0.5);
    onRatioChange(0.5);
  });
  return dividerElement;
}

/**
 * 在面板底部给左右两侧各放一个横向滚动条。
 * 两侧编辑器和整个文件一样高，它们自带的滚动条在文件末尾，平时看不到，所以另外做一个固定在底部的，和编辑器同步。
 * 返回清理函数。
 */
function setUpScrollbars(mergeView: MergeView, parent: HTMLElement, divider: HTMLElement): () => void {
  const row = parent.appendChild(document.createElement('div'));
  row.className = 'diff-scrollbars';

  const createScrollbar = (editor: EditorView) => {
    const scroller = editor.scrollDOM;
    const scrollbar = row.appendChild(document.createElement('div'));
    scrollbar.className = 'diff-scrollbar';
    const content = scrollbar.appendChild(document.createElement('div'));
    // 位置相同时再赋值不会触发滚动事件，所以两边互相同步不会没完没了
    scrollbar.addEventListener('scroll', () => { scroller.scrollLeft = scrollbar.scrollLeft; });
    scroller.addEventListener('scroll', () => { scrollbar.scrollLeft = scroller.scrollLeft; });
    /** 按编辑器当前的宽度调整滚动条，返回这一侧是否需要滚动 */
    return () => {
      scrollbar.style.width = `${scroller.clientWidth}px`;
      content.style.width = `${scroller.scrollWidth}px`;
      scrollbar.scrollLeft = scroller.scrollLeft;
      return scroller.scrollWidth > scroller.clientWidth;
    };
  };
  const updateLeft = createScrollbar(mergeView.a);
  const updateRight = createScrollbar(mergeView.b);

  const update = () => {
    row.style.columnGap = `${divider.offsetWidth}px`;
    const leftNeeded = updateLeft();
    const rightNeeded = updateRight();
    row.classList.toggle('is-hidden', !leftNeeded && !rightNeeded);
  };
  // 拖动分割线、改变窗口大小、编辑或滚动到更长的行，都会改变这些元素的宽度
  const observer = new ResizeObserver(update);
  for (const editor of [mergeView.a, mergeView.b]) {
    observer.observe(editor.scrollDOM);
    observer.observe(editor.contentDOM);
  }
  return () => {
    observer.disconnect();
    row.remove();
  };
}

/** 给左右对比加上可拖动的分割线和底部的横向滚动条，返回清理函数 */
export function setUpSplitPanes(
  mergeView: MergeView, parent: HTMLElement, initialRatio: number, onRatioChange: (ratio: number) => void,
): () => void {
  const divider = setUpDivider(mergeView, initialRatio, onRatioChange);
  return setUpScrollbars(mergeView, parent, divider);
}
