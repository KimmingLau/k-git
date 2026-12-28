import React, { useEffect, useState } from 'react';
import BranchSection from '../shared/BranchSection';
import { ExtensionMessage } from '../shared/types';
import { Icon, useDragResize } from '../shared/ui';
import { onMessage, postMessage } from '../shared/vscodeApi';
import CommitList from './CommitList';
import Details from './Details';
import { useStore } from './store';
import Toolbar from './Toolbar';

const TOAST_MS = 3000;

/** 完整的 Git Log 页面。在独立窗口里时左边带着分支区 */
export default function App({ inWindow }: { inWindow: boolean }) {
  const { branches, tags, stashes, favorites, filters } = useStore();
  const { setCommits, setBranches, setRefs, setRepositories, setLoading, setDetail, setComparison, detailsOpen } = useStore();
  const [toast, setToast] = useState('');
  // 左侧分支区的宽度
  const branchPane = useDragResize(240, { min: 160, max: () => Math.round(window.innerWidth * 0.35), axis: 'x' });
  // 右侧详情面板的宽度，拖动分隔条调整（往左拖变宽）
  const details = useDragResize(Math.max(280, Math.round(window.innerWidth * 0.32)), {
    min: 200,
    max: () => (inWindow ? Math.round(window.innerWidth * 0.45) : window.innerWidth - 300),
    axis: 'x',
    direction: -1,
  });

  useEffect(() => {
    const unsubscribe = onMessage((message: ExtensionMessage) => {
      switch (message.type) {
        case 'loadCommits': setCommits(message.commits, message.hasMore, message.filters, message.userName, message.dateFormat); break;
        case 'loadBranches': setBranches(message.branches); break;
        case 'loadRefs': setRefs({ branches: message.branches, tags: message.tags, stashes: message.stashes, favorites: message.favorites }); break;
        case 'loadRepositories': setRepositories(message.repositories, message.active); break;
        case 'setLoading': setLoading(message.loading); break;
        case 'loadCommitDetail': setDetail(message.detail); break;
        case 'loadComparison': setComparison(message.hash, message.files); break;
        case 'copyText':
          void navigator.clipboard.writeText(message.text);
          setToast(message.message);
          window.setTimeout(() => setToast(''), TOAST_MS);
          break;
      }
    });
    postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  return (
    <div className={`log-root${inWindow ? ' has-branches' : ''}`}>
      {inWindow && (
        <>
          <div className="log-branches" style={{ width: branchPane.size }}>
            <BranchSection branches={branches} tags={tags} stashes={stashes} favorites={favorites} logBranch={filters.branch} />
          </div>
          <div className="log-splitter is-left" onMouseDown={branchPane.onMouseDown} />
        </>
      )}
      <div className="log-main">
        <Toolbar />
        <CommitList />
      </div>
      {detailsOpen && (
        <>
          <div className="log-splitter" onMouseDown={details.onMouseDown} />
          <div className="log-side" style={{ width: details.size }}>
            <Details />
          </div>
        </>
      )}
      {toast && <div className="kg-toast log-toast"><Icon name="pass-filled" />{toast}</div>}
    </div>
  );
}
