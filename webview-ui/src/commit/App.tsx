import React, { useEffect, useState } from 'react';
import { create } from 'zustand';
import { StatusFile, ExtensionMessage } from '../shared/types';
import { postMessage, onMessage } from '../shared/vscodeApi';

interface CommitState {
  files: StatusFile[];
  selectedFile: string | null;
  diff: string;
  message: string;
  amend: boolean;
  signoff: boolean;
  toast: string;
  setFiles: (files: StatusFile[]) => void;
  setSelected: (path: string | null) => void;
  setDiff: (diff: string) => void;
  setMessage: (msg: string) => void;
  setAmend: (v: boolean) => void;
  setSignoff: (v: boolean) => void;
  setToast: (msg: string) => void;
}

const useStore = create<CommitState>((set) => ({
  files: [],
  selectedFile: null,
  diff: '',
  message: '',
  amend: false,
  signoff: false,
  toast: '',
  setFiles: (files) => set({ files }),
  setSelected: (path) => set({ selectedFile: path, diff: '' }),
  setDiff: (diff) => set({ diff }),
  setMessage: (message) => set({ message }),
  setAmend: (amend) => set({ amend }),
  setSignoff: (signoff) => set({ signoff }),
  setToast: (toast) => set({ toast }),
}));

export default function App() {
  const { files, selectedFile, diff, message, amend, signoff, toast,
    setFiles, setSelected, setDiff, setMessage, setAmend, setSignoff, setToast } = useStore();

  useEffect(() => {
    const unsub = onMessage((msg: ExtensionMessage) => {
      switch (msg.type) {
        case 'loadStatus': setFiles(msg.files); break;
        case 'loadFileDiff': setDiff(msg.diff); break;
        case 'operationResult':
          setToast(msg.message);
          setTimeout(() => setToast(''), 3000);
          break;
      }
    });
    postMessage({ type: 'getStatus' });
    return unsub;
  }, []);

  const conflicts = files.filter(f => f.conflict);
  const staged = files.filter(f => f.staged);
  const unstaged = files.filter(f => !f.staged && !f.conflict);

  const handleFileClick = (path: string) => {
    setSelected(path);
    postMessage({ type: 'getFileDiff', hash: 'HEAD', path });
  };

  const handleConflictFileClick = (path: string) => {
    postMessage({ type: 'openMergeForFile', path });
  };

  const handleCommit = () => {
    if (!message.trim()) return;
    postMessage({ type: 'commit', message: message.trim(), amend, signoff });
    setMessage('');
  };

  const commonTypes = ['feat', 'fix', 'docs', 'style', 'refactor', 'test', 'chore'];

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', height: '100vh',
      fontFamily: 'var(--vscode-font-family)', fontSize: 13,
      color: 'var(--vscode-foreground)', background: 'var(--vscode-editor-background)'
    }}>
      {/* Top: file tree + diff */}
      <div style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
        {/* File tree */}
        <div style={{
          width: 260, borderRight: '1px solid var(--vscode-sideBar-border)',
          display: 'flex', flexDirection: 'column', overflow: 'hidden'
        }}>
          {/* Conflicts */}
          {conflicts.length > 0 && (
            <>
              <ConflictSectionHeader title={`Conflicts (${conflicts.length})`} />
              <div style={{ overflowY: 'auto', flex: '0 0 auto', maxHeight: '30%' }}>
                {conflicts.map(f => (
                  <ConflictFileItem key={f.path} file={f} onClick={() => handleConflictFileClick(f.path)} />
                ))}
              </div>
            </>
          )}

          {/* Staged */}
          <SectionHeader title={`Staged (${staged.length})`} onStageAll={() => postMessage({ type: 'unstageAll' })} actionLabel="Unstage All" />
          <div style={{ overflowY: 'auto', flex: '0 0 auto', maxHeight: '40%' }}>
            {staged.map(f => (
              <FileItem key={f.path} file={f} selected={selectedFile === f.path}
                onClick={() => handleFileClick(f.path)}
                onToggle={() => postMessage({ type: 'unstageFile', path: f.path })}
                staged={true}
              />
            ))}
            {staged.length === 0 && <EmptyHint>No staged changes</EmptyHint>}
          </div>

          {/* Unstaged */}
          <SectionHeader title={`Unstaged (${unstaged.length})`} onStageAll={() => postMessage({ type: 'stageAll' })} actionLabel="Stage All" />
          <div style={{ overflowY: 'auto', flex: 1 }}>
            {unstaged.map(f => (
              <FileItem key={f.path} file={f} selected={selectedFile === f.path}
                onClick={() => handleFileClick(f.path)}
                onToggle={() => postMessage({ type: 'stageFile', path: f.path })}
                staged={false}
              />
            ))}
            {unstaged.length === 0 && <EmptyHint>No unstaged changes</EmptyHint>}
          </div>
        </div>

        {/* Diff viewer */}
        <div style={{ flex: 1, overflow: 'auto', fontFamily: 'monospace', fontSize: 11 }}>
          {selectedFile ? (
            diff ? <SimpleDiff diff={diff} /> : (
              <div style={{ padding: 16, color: 'var(--vscode-descriptionForeground)' }}>Loading diff...</div>
            )
          ) : (
            <div style={{ padding: 24, color: 'var(--vscode-descriptionForeground)' }}>
              Click a file to view diff
            </div>
          )}
        </div>
      </div>

      {/* Bottom: commit form */}
      <div style={{
        borderTop: '1px solid var(--vscode-sideBar-border)',
        padding: '8px 12px',
        background: 'var(--vscode-sideBar-background)',
        flexShrink: 0,
      }}>
        {/* Conventional commit type chips */}
        <div style={{ display: 'flex', gap: 4, marginBottom: 6, flexWrap: 'wrap' }}>
          {commonTypes.map(type => (
            <button
              key={type}
              className="secondary"
              style={{ fontSize: 10, padding: '2px 6px' }}
              onClick={() => setMessage(message ? `${type}: ${message.replace(/^\w+:\s*/, '')}` : `${type}: `)}
            >
              {type}
            </button>
          ))}
        </div>

        <textarea
          value={message}
          onChange={e => setMessage(e.target.value)}
          placeholder="Commit message (Ctrl+Enter to commit)"
          onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleCommit(); }}
          style={{
            width: '100%', minHeight: 60, resize: 'vertical',
            background: 'var(--vscode-input-background)',
            color: 'var(--vscode-input-foreground)',
            border: '1px solid var(--vscode-input-border, transparent)',
            padding: 6, borderRadius: 2, fontFamily: 'inherit', fontSize: 12,
            outline: 'none',
          }}
        />

        <div style={{ display: 'flex', gap: 8, marginTop: 6, alignItems: 'center' }}>
          <label style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={amend} onChange={e => setAmend(e.target.checked)} />
            Amend
          </label>
          <label style={{ display: 'flex', gap: 4, alignItems: 'center', fontSize: 12, cursor: 'pointer' }}>
            <input type="checkbox" checked={signoff} onChange={e => setSignoff(e.target.checked)} />
            Sign-off
          </label>
          <div style={{ flex: 1 }} />
          {toast && <span style={{ fontSize: 11, color: 'var(--vscode-descriptionForeground)' }}>{toast}</span>}
          <button
            onClick={handleCommit}
            disabled={!message.trim() || staged.length === 0}
            style={{ opacity: (!message.trim() || staged.length === 0) ? 0.5 : 1 }}
          >
            {amend ? 'Amend Commit' : 'Commit'}
          </button>
        </div>
      </div>
    </div>
  );
}

function SectionHeader({ title, onStageAll, actionLabel }: { title: string; onStageAll: () => void; actionLabel: string }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '4px 8px', background: 'var(--vscode-sideBarSectionHeader-background, #252526)',
      fontSize: 11, fontWeight: 600, borderBottom: '1px solid var(--vscode-sideBar-border)',
      userSelect: 'none',
    }}>
      <span>{title}</span>
      <button className="secondary" style={{ fontSize: 10, padding: '1px 5px' }} onClick={onStageAll}>
        {actionLabel}
      </button>
    </div>
  );
}

function FileItem({ file, selected, onClick, onToggle, staged }: {
  file: StatusFile; selected: boolean; onClick: () => void;
  onToggle: () => void; staged: boolean;
}) {
  return (
    <div
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', padding: '3px 8px', cursor: 'pointer',
        fontSize: 12, gap: 6,
        background: selected ? 'var(--vscode-list-activeSelectionBackground)' : 'transparent',
      }}
      onMouseEnter={e => { if (!selected) (e.currentTarget as HTMLElement).style.background = 'var(--vscode-list-hoverBackground)'; }}
      onMouseLeave={e => { if (!selected) (e.currentTarget as HTMLElement).style.background = 'transparent'; }}
    >
      <input
        type="checkbox"
        checked={staged}
        onChange={e => { e.stopPropagation(); onToggle(); }}
        onClick={e => e.stopPropagation()}
        style={{ cursor: 'pointer' }}
      />
      <span style={{ fontSize: 10, fontWeight: 'bold', color: staged ? '#73c991' : '#e2c08d', width: 12 }}>
        {file.index !== ' ' ? file.index : file.working}
      </span>
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {file.path.split('/').pop()}
      </span>
    </div>
  );
}

function ConflictSectionHeader({ title }: { title: string }) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
      padding: '4px 8px', background: 'rgba(241,76,76,0.15)',
      fontSize: 11, fontWeight: 600, borderBottom: '1px solid var(--vscode-sideBar-border)',
      userSelect: 'none', color: '#f14c4c',
    }}>
      <span>⚠ {title}</span>
    </div>
  );
}

function ConflictFileItem({ file, onClick }: { file: StatusFile; onClick: () => void }) {
  const [hovered, setHovered] = React.useState(false);
  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex', alignItems: 'center', padding: '3px 8px', cursor: 'pointer',
        fontSize: 12, gap: 6,
        background: hovered ? 'var(--vscode-list-hoverBackground)' : 'transparent',
      }}
      title="Click to open Merge Editor"
    >
      <span style={{ fontSize: 10, fontWeight: 'bold', color: '#f14c4c', width: 20 }}>
        {file.index}{file.working}
      </span>
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {file.path.split('/').pop()}
      </span>
      <span style={{ fontSize: 10, color: 'var(--vscode-descriptionForeground)' }}>merge</span>
    </div>
  );
}

function EmptyHint({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ padding: '8px 12px', fontSize: 11, color: 'var(--vscode-descriptionForeground)', fontStyle: 'italic' }}>
      {children}
    </div>
  );
}

function SimpleDiff({ diff }: { diff: string }) {
  return (
    <div>
      {diff.split('\n').map((line, i) => {
        let bg = 'transparent', color = 'var(--vscode-foreground)';
        if (line.startsWith('+') && !line.startsWith('+++')) { bg = 'rgba(115,201,145,0.15)'; color = '#73c991'; }
        else if (line.startsWith('-') && !line.startsWith('---')) { bg = 'rgba(241,76,76,0.15)'; color = '#f14c4c'; }
        else if (line.startsWith('@@')) { bg = 'rgba(61,133,230,0.1)'; color = '#3b9fe8'; }
        return (
          <div key={i} style={{ background: bg, color, padding: '0 8px', whiteSpace: 'pre', lineHeight: 1.5 }}>
            {line || ' '}
          </div>
        );
      })}
    </div>
  );
}
