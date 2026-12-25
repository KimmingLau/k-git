import React, { useEffect, useRef, useState } from 'react';
import { t } from '../shared/i18n';
import { ExtensionMessage } from '../shared/types';
import { Icon, IconButton } from '../shared/ui';
import { getState, onMessage, postMessage, request, setState } from '../shared/vscodeApi';
import { createDiffView, DiffView } from './editor';

type LoadedDiff = Extract<ExtensionMessage, { type: 'loadDiff' }>;

interface SavedState { layout: 'split' | 'unified'; collapse: boolean }

/** 停止输入多久后把改动写回文件 */
const SAVE_DELAY_MS = 500;

export default function App() {
  const saved = getState<SavedState>();
  const [diff, setDiff] = useState<LoadedDiff | null>(null);
  const [layout, setLayout] = useState<'split' | 'unified'>(saved?.layout ?? 'split');
  const [collapse, setCollapse] = useState(saved?.collapse ?? true);
  const [position, setPosition] = useState({ current: 0, total: 0 });
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<DiffView | null>(null);
  /** 有还没写回文件的编辑时为 true；这期间不接受磁盘上的旧内容，避免把正在输入的内容冲掉 */
  const dirtyRef = useRef(false);
  const saveTimer = useRef<number>();

  useEffect(() => {
    const unsubscribe = onMessage((message: ExtensionMessage) => {
      if (message.type === 'loadDiff') setDiff(message);
    });
    postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  useEffect(() => setState<SavedState>({ layout, collapse }), [layout, collapse]);

  const text = diff?.content.kind === 'text' ? diff.content : undefined;
  // 这些东西变了就要重建编辑器；只是右侧内容或勾选情况变了则原地更新
  const viewKey = text && diff
    ? JSON.stringify([diff.path, diff.source, layout, collapse, diff.editable, diff.selection !== undefined, text.original])
    : '';

  useEffect(() => {
    if (!text || !diff || !containerRef.current) return;
    const filePath = diff.path;
    dirtyRef.current = false;
    const view = createDiffView({
      parent: containerRef.current,
      path: filePath,
      original: text.original,
      modified: text.modified,
      layout,
      editable: diff.editable,
      selection: diff.selection,
      collapseUnchanged: collapse,
      labels: { include: t('Include this change in the commit'), revert: t('Revert this change') },
      onEdit: content => {
        dirtyRef.current = true;
        window.clearTimeout(saveTimer.current);
        saveTimer.current = window.setTimeout(() => {
          request({ type: 'writeFile', path: filePath, content })
            .catch(() => { /* 错误已由扩展侧提示 */ })
            .finally(() => {
              // 写的过程中如果又有新的输入，等下一次写完再解除
              if (viewRef.current?.modified() === content) dirtyRef.current = false;
            });
        }, SAVE_DELAY_MS);
      },
      onSelectionChange: (excluded, total, partialContent, basedOn) => {
        postMessage({ type: 'setChunkSelection', path: filePath, excluded, total, partialContent, basedOn });
      },
      onPositionChange: (current, total) => setPosition({ current, total }),
    });
    viewRef.current = view;
    return () => {
      window.clearTimeout(saveTimer.current);
      view.destroy();
      viewRef.current = null;
    };
  }, [viewKey]);

  // 同一个文件收到新数据：把右侧内容和勾选情况同步进现有的编辑器
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !text || !diff) return;
    if (!dirtyRef.current && view.modified() !== text.modified.replace(/\r\n?/g, '\n')) view.setModified(text.modified);
    if (diff.selection) view.setSelection(diff.selection);
  }, [diff]);

  if (!diff) {
    return <div className="diff-app"><div className="diff-notice">{t('Select a file to see its differences')}</div></div>;
  }

  const sides = diff.originalLabel ? `${diff.originalLabel}  →  ${diff.modifiedLabel}` : diff.modifiedLabel;

  return (
    <div className="diff-app">
      <div className="diff-toolbar">
        <IconButton icon="arrow-up" title={t('Previous Change')} disabled={!text} onClick={() => viewRef.current?.previous()} />
        <IconButton icon="arrow-down" title={t('Next Change')} disabled={!text} onClick={() => viewRef.current?.next()} />
        {text && <span className="diff-counter">{position.total === 0 ? t('No differences') : `${position.current} / ${position.total}`}</span>}
        <span className="diff-separator" />
        <IconButton
          icon={layout === 'split' ? 'diff-single' : 'split-horizontal'}
          title={layout === 'split' ? t('Show Unified') : t('Show Side by Side')}
          onClick={() => setLayout(layout === 'split' ? 'unified' : 'split')}
        />
        <IconButton icon="fold" title={t('Collapse Unchanged Lines')} active={collapse} onClick={() => setCollapse(!collapse)} />
        <span className="diff-path" title={diff.oldPath ? `${diff.oldPath} → ${diff.path}` : diff.path}>
          <Icon name="file" />
          {diff.path}
        </span>
        <span className="diff-sides">{sides}</span>
        <span className="kg-spacer" />
        <IconButton icon="arrow-left" title={t('Previous File')} onClick={() => postMessage({ type: 'openAdjacentFileDiff', direction: 'prev' })} />
        <IconButton icon="arrow-right" title={t('Next File')} onClick={() => postMessage({ type: 'openAdjacentFileDiff', direction: 'next' })} />
        <IconButton icon="go-to-file" title={t('Open File')} onClick={() => postMessage({ type: 'openInEditor', path: diff.path })} />
      </div>

      {text && <div className="diff-editor" ref={containerRef} />}
      {diff.content.kind === 'binary' && <div className="diff-notice">{t('Binary file. Differences cannot be shown.')}</div>}
      {diff.content.kind === 'tooLarge' && <div className="diff-notice">{t('This file is too large to show differences.')}</div>}
      {diff.content.kind === 'image' && (
        <div className="diff-images">
          {[diff.content.original, diff.content.modified].map((image, index) => (
            <figure key={index}>
              <figcaption>{index === 0 ? diff.originalLabel : diff.modifiedLabel}</figcaption>
              {image ? <img src={image} alt="" /> : <div className="diff-notice">{t('The file does not exist on this side')}</div>}
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}
