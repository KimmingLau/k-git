import React, { useEffect, useRef, useState } from 'react';
import { t } from '../shared/i18n';
import { DiffLanding, ExtensionMessage } from '../shared/types';
import { Icon, IconButton } from '../shared/ui';
import { getState, onMessage, postMessage, request, setState } from '../shared/vscodeApi';
import { createDiffView, DiffView } from './editor';

type LoadedDiff = Extract<ExtensionMessage, { type: 'loadDiff' }>;

interface SavedState { layout: 'split' | 'unified'; collapse: boolean; splitRatio?: number }

/** 停止输入多久后把改动写回文件 */
const SAVE_DELAY_MS = 500;

export default function App() {
  const saved = getState<SavedState>();
  const [diff, setDiff] = useState<LoadedDiff | null>(null);
  const [layout, setLayout] = useState<'split' | 'unified'>(saved?.layout ?? 'split');
  const [collapse, setCollapse] = useState(saved?.collapse ?? true);
  /** 左右对比时左侧占的宽度比例，切换文件后保持不变 */
  const [splitRatio, setSplitRatio] = useState(saved?.splitRatio ?? 0.5);
  const [position, setPosition] = useState({ current: 0, total: 0 });
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<DiffView | null>(null);
  /** 有还没写回文件的编辑时为 true；这期间不接受磁盘上的旧内容，避免把正在输入的内容冲掉 */
  const dirtyRef = useRef(false);
  const saveTimer = useRef<number>();
  /** 立即写回还在等待的编辑；没有等待中的编辑时是 undefined */
  const pendingSave = useRef<() => void>();
  /** 正在切换文件；连续点击时忽略后面的点击，避免跳过文件 */
  const switchingRef = useRef(false);

  useEffect(() => {
    const unsubscribe = onMessage((message: ExtensionMessage) => {
      if (message.type === 'loadDiff') setDiff(message);
      if (message.type === 'loadChunkSelection') {
        setDiff(shown => (shown?.path === message.path ? { ...shown, selection: message.selection } : shown));
      }
    });
    postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  useEffect(() => setState<SavedState>({ layout, collapse, splitRatio }), [layout, collapse, splitRatio]);

  const text = diff?.content.kind === 'text' ? diff.content : undefined;
  /** 文件只存在于一边时只显示一栏；另一边是空的，没有可对比的内容 */
  const onlySide = text?.onlySide;
  const original = onlySide ? '' : text?.original ?? '';
  const modified = (onlySide === 'original' ? text?.original : text?.modified) ?? '';
  // 这些东西变了就要重建编辑器；只是右侧内容或勾选情况变了则原地更新
  const viewKey = text && diff
    ? JSON.stringify([diff.path, diff.source, layout, collapse, diff.editable, diff.selection !== undefined, onlySide, original])
    : '';

  useEffect(() => {
    if (!text || !diff || !containerRef.current) return;
    const filePath = diff.path;
    dirtyRef.current = false;
    const view = createDiffView({
      parent: containerRef.current,
      path: filePath,
      original,
      modified,
      layout: onlySide ? 'unified' : layout,
      singleSide: onlySide !== undefined,
      splitRatio,
      editable: diff.editable,
      selection: diff.selection,
      collapseUnchanged: collapse,
      labels: { include: t('Include this change in the commit'), revert: t('Revert this change') },
      onEdit: content => {
        dirtyRef.current = true;
        window.clearTimeout(saveTimer.current);
        pendingSave.current = () => {
          window.clearTimeout(saveTimer.current);
          pendingSave.current = undefined;
          request({ type: 'writeFile', path: filePath, content })
            .catch(() => { /* 错误已由扩展侧提示 */ })
            .finally(() => {
              // 写的过程中如果又有新的输入，等下一次写完再解除
              if (viewRef.current?.modified() === content) dirtyRef.current = false;
            });
        };
        saveTimer.current = window.setTimeout(pendingSave.current, SAVE_DELAY_MS);
      },
      onSelectionChange: (excluded, total, partialContent, basedOn) => {
        postMessage({ type: 'setChunkSelection', path: filePath, excluded, total, partialContent, basedOn });
      },
      onPositionChange: (current, total) => setPosition({ current, total }),
      onSplitRatioChange: setSplitRatio,
    });
    viewRef.current = view;
    return () => {
      // 编辑器要换掉了，还没写回的编辑先写回去，否则会丢
      pendingSave.current?.();
      view.destroy();
      viewRef.current = null;
    };
  }, [viewKey]);

  // 同一个文件收到新数据：把右侧内容和勾选情况同步进现有的编辑器
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !text || !diff) return;
    if (!dirtyRef.current && view.modified() !== modified.replace(/\r\n?/g, '\n')) view.setModified(modified);
    if (diff.selection) view.setSelection(diff.selection);
    if (diff.landing) view.land(diff.landing);
  }, [diff]);

  /** 切换到相邻的文件，停在 landing 指定的那处改动 */
  const switchFile = (direction: 'prev' | 'next', landing: DiffLanding) => {
    if (switchingRef.current) return;
    switchingRef.current = true;
    pendingSave.current?.();
    request({ type: 'openAdjacentFileDiff', direction, landing })
      .catch(() => { /* 错误已由扩展侧提示 */ })
      .finally(() => { switchingRef.current = false; });
  };

  /** 跳到上一处或下一处改动；这个文件里已经到头（或没有可跳的内容）就切到相邻的文件 */
  const moveChange = (direction: 'prev' | 'next') => {
    if (!viewRef.current?.move(direction)) switchFile(direction, direction === 'next' ? 'first' : 'last');
  };

  if (!diff) {
    return <div className="diff-app"><div className="diff-notice">{t('Select a file to see its differences')}</div></div>;
  }

  const compared = diff.originalLabel ? `${diff.originalLabel}  →  ${diff.modifiedLabel}` : diff.modifiedLabel;
  const presence = onlySide === 'modified' ? t('New file') : t('Deleted file');
  const sides = onlySide ? presence : compared;

  return (
    <div className="diff-app">
      <div className="diff-toolbar">
        <IconButton icon="arrow-up" title={t('Previous Change')} onClick={() => moveChange('prev')} />
        <IconButton icon="arrow-down" title={t('Next Change')} onClick={() => moveChange('next')} />
        {text && <span className="diff-counter">{position.total === 0 ? t('No differences') : `${position.current} / ${position.total}`}</span>}
        <span className="diff-separator" />
        <IconButton
          icon={layout === 'split' ? 'diff-single' : 'split-horizontal'}
          title={layout === 'split' ? t('Show Unified') : t('Show Side by Side')}
          disabled={onlySide !== undefined}
          onClick={() => setLayout(layout === 'split' ? 'unified' : 'split')}
        />
        <IconButton icon="fold" title={t('Collapse Unchanged Lines')} active={collapse} disabled={onlySide !== undefined} onClick={() => setCollapse(!collapse)} />
        <span className="diff-path" title={diff.oldPath ? `${diff.oldPath} → ${diff.path}` : diff.path}>
          <Icon name="file" />
          {diff.path}
        </span>
        <span className="diff-sides">{sides}</span>
        <span className="kg-spacer" />
        <IconButton icon="arrow-left" title={t('Previous File')} onClick={() => switchFile('prev', 'first')} />
        <IconButton icon="arrow-right" title={t('Next File')} onClick={() => switchFile('next', 'first')} />
        <IconButton icon="go-to-file" title={t('Open File')} onClick={() => postMessage({ type: 'openInEditor', path: diff.path })} />
      </div>

      {text && <div className={`diff-editor${onlySide ? ' is-single' : ''}${onlySide === 'original' ? ' is-deleted' : ''}`} ref={containerRef} />}
      {diff.content.kind === 'binary' && <div className="diff-notice">{t('Binary file. Differences cannot be shown.')}</div>}
      {diff.content.kind === 'tooLarge' && <div className="diff-notice">{t('This file is too large to show differences.')}</div>}
      {diff.content.kind === 'image' && (
        <div className="diff-images">
          {[
            { image: diff.content.original, label: diff.originalLabel },
            { image: diff.content.modified, label: diff.modifiedLabel },
          ].filter(side => side.image).map(side => (
            <figure key={side.label}>
              <figcaption>{side.label}</figcaption>
              <img src={side.image} alt="" />
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}
