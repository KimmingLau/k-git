import React, { useEffect, useRef } from 'react';
import BranchSection from '../shared/BranchSection';
import { ExtensionMessage } from '../shared/types';
import { useDragResize } from '../shared/ui';
import { onMessage, postMessage } from '../shared/vscodeApi';
import CommitPanel from './CommitPanel';
import { useStore } from './store';

/** 分支区最矮留多高 */
const MIN_BRANCH_HEIGHT = 140;

export default function App() {
  const { branches, tags, stashes, favorites, logBranch, logInWindow } = useStore();
  const { setChanges, setRefs, setLogBranch, setLogInWindow, setRepositories } = useStore();
  // 上半部分是提交面板，下半部分是分支；中间的分隔条可以拖动
  const commitPaneRef = useRef<HTMLDivElement>(null);
  const commitPane = useDragResize(Math.round(window.innerHeight * 0.62), {
    // 提交面板最矮能到多少：除了改动列表之外的部分（标题、提交框）保持原样，列表缩到它的最小高度
    min: () => {
      const pane = commitPaneRef.current;
      const list = pane?.querySelector<HTMLElement>('.change-list');
      if (!pane || !list) return 0;
      return pane.offsetHeight - list.offsetHeight + parseFloat(getComputedStyle(list).minHeight);
    },
    max: () => window.innerHeight - MIN_BRANCH_HEIGHT,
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
      } else if (message.type === 'setLogBranch') {
        setLogBranch(message.branch);
      } else if (message.type === 'setLogInWindow') {
        setLogInWindow(message.inWindow);
      }
    });
    postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  return (
    <div className="sidebar-root">
      <div className={`commit-pane${logInWindow ? ' is-alone' : ''}`} ref={commitPaneRef} style={logInWindow ? undefined : { height: commitPane.size }}>
        <CommitPanel />
      </div>
      {!logInWindow && (
        <>
          <div className="resize-handle" onMouseDown={commitPane.onMouseDown} />
          <div className="branch-pane">
            <BranchSection branches={branches} tags={tags} stashes={stashes} favorites={favorites} logBranch={logBranch} />
          </div>
        </>
      )}
    </div>
  );
}
