import React, { useEffect, useState } from 'react';
import { ExtensionMessage } from '../shared/types';
import { Icon, useDragResize } from '../shared/ui';
import { onMessage, postMessage } from '../shared/vscodeApi';
import CommitList from './CommitList';
import Details from './Details';
import { useStore } from './store';
import Toolbar from './Toolbar';

const TOAST_MS = 3000;

export default function App() {
  const { setCommits, setBranches, setRepositories, setLoading, setDetail, setComparison, detailsOpen } = useStore();
  const [toast, setToast] = useState('');
  // 右侧详情面板的宽度，拖动分隔条调整（往左拖变宽）
  const details = useDragResize(Math.max(280, Math.round(window.innerWidth * 0.32)), {
    min: 200,
    max: () => window.innerWidth - 300,
    axis: 'x',
    direction: -1,
  });

  useEffect(() => {
    const unsubscribe = onMessage((message: ExtensionMessage) => {
      switch (message.type) {
        case 'loadCommits': setCommits(message.commits, message.hasMore, message.filters, message.userName, message.dateFormat); break;
        case 'loadBranches': setBranches(message.branches); break;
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
    <div className="log-root">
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
