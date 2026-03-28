import React, { useEffect } from 'react';
import { onMessage, postMessage } from '../shared/vscodeApi';
import { useStore } from './store';
import { ExtensionMessage } from '../shared/types';
import LogPane from './LogPane';

export default function App() {
  const {
    setCommits, setLogBranches,
    setCommitDetail, setFileDiff, setLoading, setActiveBranch, setToast, toast,
  } = useStore();

  useEffect(() => {
    const unsub = onMessage((msg: ExtensionMessage) => {
      switch (msg.type) {
        case 'loadCommits':      setCommits(msg.commits, msg.totalCount); break;
        case 'loadLogBranches':  setLogBranches(msg.branches); break;
        case 'loadCommitDetail': setCommitDetail(msg.detail); break;
        case 'loadFileDiff':     setFileDiff(msg.path, msg.diff); break;
        case 'setLoading':       setLoading(msg.loading); break;
        case 'setActiveBranch':  setActiveBranch(msg.branch); break;
        case 'operationResult':
          setToast(msg.message);
          if (msg.success) setTimeout(() => setToast(''), 3000);
          break;
      }
    });

    postMessage({ type: 'getCommits' });

    return unsub;
  }, []);

  return (
    <div className="app-root">
      {toast && <div className="toast-bar">{toast}</div>}
      <LogPane />
    </div>
  );
}
