import React, { useEffect } from 'react';
import { onMessage, postMessage } from '../shared/vscodeApi';
import { useStore } from './store';
import { ExtensionMessage } from '../shared/types';
import LogPane from './LogPane';

export default function App() {
  const { setCommits, setCommitDetail, setLoading, setActiveBranch, setToast, toast } = useStore();

  useEffect(() => {
    const unsub = onMessage((msg: ExtensionMessage) => {
      switch (msg.type) {
        case 'loadCommits':      setCommits(msg.commits); break;
        case 'loadCommitDetail': setCommitDetail(msg.detail); break;
        case 'setLoading':       setLoading(msg.loading); break;
        case 'setActiveBranch':  setActiveBranch(msg.branch); break;
        case 'operationResult':
          setToast(msg.message);
          if (msg.success) setTimeout(() => setToast(''), 3000);
          break;
      }
    });

    postMessage({ type: 'ready' });

    return unsub;
  }, []);

  return (
    <div className="app-root">
      {toast && <div className="toast-bar">{toast}</div>}
      <LogPane />
    </div>
  );
}
