import React, { useEffect } from 'react';
import { ExtensionMessage } from '../shared/types';
import { useDragResize } from '../shared/ui';
import { onMessage, postMessage } from '../shared/vscodeApi';
import BranchSection from './BranchSection';
import CommitPanel from './CommitPanel';
import { useStore } from './store';

const MIN_PANE_HEIGHT = 140;

export default function App() {
  const { setChanges, setRefs, setRepositories } = useStore();
  // 上半部分是提交面板，下半部分是分支；中间的分隔条可以拖动
  const commitPane = useDragResize(Math.round(window.innerHeight * 0.62), {
    min: MIN_PANE_HEIGHT,
    max: () => window.innerHeight - MIN_PANE_HEIGHT,
    axis: 'y',
  });

  useEffect(() => {
    const unsubscribe = onMessage((message: ExtensionMessage) => {
      if (message.type === 'loadChanges') {
        const { changes, operation, branch, conflictLabels, mergeMessage } = message;
        setChanges({ changes, operation, branch, conflictLabels, mergeMessage });
      } else if (message.type === 'loadRepositories') {
        setRepositories(message.repositories, message.active);
      } else if (message.type === 'loadRefs') {
        setRefs({ branches: message.branches, tags: message.tags, stashes: message.stashes, favorites: message.favorites });
      }
    });
    postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  return (
    <div className="sidebar-root">
      <div className="commit-pane" style={{ height: commitPane.size }}>
        <CommitPanel />
      </div>
      <div className="resize-handle" onMouseDown={commitPane.onMouseDown} />
      <div className="branch-pane">
        <BranchSection />
      </div>
    </div>
  );
}
