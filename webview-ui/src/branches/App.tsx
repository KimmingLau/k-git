import React, { useEffect } from 'react';
import { BranchInfo, ExtensionMessage } from '../shared/types';
import { postMessage, onMessage } from '../shared/vscodeApi';
import { create } from 'zustand';

interface BranchState {
  branches: BranchInfo[];
  setBranches: (branches: BranchInfo[]) => void;
}

const useStore = create<BranchState>((set) => ({
  branches: [],
  setBranches: (branches) => set({ branches }),
}));

export default function App() {
  const { branches, setBranches } = useStore();

  useEffect(() => {
    const unsub = onMessage((msg: ExtensionMessage) => {
      if (msg.type === 'loadBranches') setBranches(msg.branches);
    });
    postMessage({ type: 'getBranches' });
    return unsub;
  }, []);

  const local = branches.filter(b => !b.isRemote);
  const remote = branches.filter(b => b.isRemote);

  return (
    <div style={{
      fontFamily: 'var(--vscode-font-family)', fontSize: 13,
      color: 'var(--vscode-foreground)', background: 'var(--vscode-editor-background)',
      height: '100vh', overflow: 'auto', padding: 8,
    }}>
      <BranchGroup title="LOCAL BRANCHES" branches={local} />
      <BranchGroup title="REMOTE BRANCHES" branches={remote} />
    </div>
  );
}

function BranchGroup({ title, branches }: { title: string; branches: BranchInfo[] }) {
  if (branches.length === 0) return null;
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--vscode-descriptionForeground)', padding: '4px 0', userSelect: 'none' }}>
        {title}
      </div>
      {branches.map(b => <BranchRow key={b.name} branch={b} />)}
    </div>
  );
}

function BranchRow({ branch }: { branch: BranchInfo }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', padding: '4px 8px', borderRadius: 2,
      cursor: 'pointer', gap: 6,
    }}
      onMouseEnter={e => (e.currentTarget as HTMLElement).style.background = 'var(--vscode-list-hoverBackground)'}
      onMouseLeave={e => (e.currentTarget as HTMLElement).style.background = 'transparent'}
      onDoubleClick={() => postMessage({ type: 'checkout', ref: branch.name })}
    >
      <span style={{ color: branch.isHead ? '#73c991' : 'var(--vscode-descriptionForeground)', fontSize: 12 }}>
        {branch.isHead ? '★' : '○'}
      </span>
      <span style={{ flex: 1, fontWeight: branch.isHead ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {branch.name}
      </span>
      <span style={{ fontSize: 10, color: '#73c991' }}>{branch.ahead > 0 ? `↑${branch.ahead}` : ''}</span>
      <span style={{ fontSize: 10, color: '#f14c4c' }}>{branch.behind > 0 ? `↓${branch.behind}` : ''}</span>
      <span style={{ fontSize: 10, color: 'var(--vscode-descriptionForeground)' }}>{branch.lastCommitDate}</span>
    </div>
  );
}
