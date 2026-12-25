import React, { useEffect, useRef, useState } from 'react';
import { t } from '../shared/i18n';
import { ExtensionMessage, MergeConflict } from '../shared/types';
import { Button, Icon, IconButton } from '../shared/ui';
import { onMessage, postMessage, request } from '../shared/vscodeApi';
import { createMergeEditor, MergeEditor, MergeStatus } from './editor';

/** 合并编辑器：左栏我方，中间是结果，右栏对方 */
export default function App() {
  const [conflict, setConflict] = useState<MergeConflict | null>(null);
  const [status, setStatus] = useState<MergeStatus>({ unresolved: 0, conflicts: 0, merged: 0 });
  const [applying, setApplying] = useState(false);
  const oursRef = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const theirsRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<MergeEditor | null>(null);

  useEffect(() => {
    const unsubscribe = onMessage((message: ExtensionMessage) => {
      if (message.type === 'loadMergeConflict') setConflict(message.conflict);
    });
    postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!conflict || !oursRef.current || !resultRef.current || !theirsRef.current) return;
    const editor = createMergeEditor({
      parents: { ours: oursRef.current, result: resultRef.current, theirs: theirsRef.current },
      path: conflict.path,
      base: conflict.base,
      ours: conflict.ours,
      theirs: conflict.theirs,
      labels: { accept: t('Accept this side'), ignore: t('Ignore this side') },
      onStatus: setStatus,
    });
    editorRef.current = editor;
    return () => {
      editor.destroy();
      editorRef.current = null;
    };
  }, [conflict]);

  if (!conflict) {
    return <div className="merge-app"><div className="merge-notice">{t('No conflicts to resolve')}</div></div>;
  }

  const apply = () => {
    const editor = editorRef.current;
    if (!editor) return;
    setApplying(true);
    request({ type: 'applyAndContinue', path: conflict.path, content: editor.result(), unresolved: status.unresolved })
      .catch(() => { /* 错误已由扩展侧提示 */ })
      .finally(() => setApplying(false));
  };

  let summary: string;
  if (status.conflicts === 0) summary = t('No conflicts');
  else if (status.unresolved === 0) summary = t('All conflicts resolved');
  else summary = t('{0} of {1} conflicts left', status.unresolved, status.conflicts);

  return (
    <div className="merge-app">
      <div className="merge-toolbar">
        <IconButton icon="arrow-up" title={t('Previous Conflict')} disabled={status.unresolved === 0} onClick={() => editorRef.current?.previous()} />
        <IconButton icon="arrow-down" title={t('Next Conflict')} disabled={status.unresolved === 0} onClick={() => editorRef.current?.next()} />
        <span className={`merge-summary${status.unresolved > 0 ? ' is-pending' : ''}`}>
          <Icon name={status.unresolved > 0 ? 'warning' : 'pass-filled'} />
          {summary}
        </span>
        {status.merged > 0 && <span className="merge-merged">{t('{0} changes merged automatically', status.merged)}</span>}
        <span className="merge-path" title={conflict.path}><Icon name="file" />{conflict.path}</span>
        <span className="kg-spacer" />
        <IconButton icon="arrow-left" title={t('Previous File')} onClick={() => postMessage({ type: 'openAdjacentFileMerge', direction: 'prev' })} />
        <IconButton icon="arrow-right" title={t('Next File')} onClick={() => postMessage({ type: 'openAdjacentFileMerge', direction: 'next' })} />
        <Button onClick={() => postMessage({ type: 'closeView' })}>{t('Cancel')}</Button>
        <Button primary disabled={applying} onClick={apply}>{t('Apply')}</Button>
      </div>

      <div className="merge-panes">
        <div className="merge-pane">
          <div className="merge-pane-header">
            <span className="merge-pane-title" title={conflict.oursLabel}>{t('Yours')}<b>{conflict.oursLabel}</b></span>
            <IconButton
              icon="chevron-right" title={t('Use this side for all unresolved conflicts')}
              disabled={status.unresolved === 0} onClick={() => editorRef.current?.acceptAll('ours')}
            />
          </div>
          <div className="merge-editor" ref={oursRef} />
        </div>
        <div className="merge-pane">
          <div className="merge-pane-header"><span className="merge-pane-title">{t('Result')}</span></div>
          <div className="merge-editor" ref={resultRef} />
        </div>
        <div className="merge-pane">
          <div className="merge-pane-header">
            <IconButton
              icon="chevron-left" title={t('Use this side for all unresolved conflicts')}
              disabled={status.unresolved === 0} onClick={() => editorRef.current?.acceptAll('theirs')}
            />
            <span className="merge-pane-title" title={conflict.theirsLabel}>{t('Theirs')}<b>{conflict.theirsLabel}</b></span>
          </div>
          <div className="merge-editor" ref={theirsRef} />
        </div>
      </div>
    </div>
  );
}
