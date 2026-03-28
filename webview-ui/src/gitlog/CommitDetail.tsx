import React, { useState } from 'react';
import { postMessage } from '../shared/vscodeApi';
import { useStore } from './App';
import { ChangedFile } from '../shared/types';

export default function CommitDetailPanel() {
  const { selectedCommit, commitDetail, fileDiffs } = useStore();
  const [selectedFile, setSelectedFile] = useState<string | null>(null);

  if (!selectedCommit) {
    return (
      <div style={{ padding: 24, color: 'var(--vscode-descriptionForeground)', fontSize: 12 }}>
        Select a commit to view details
      </div>
    );
  }

  if (!commitDetail) {
    return (
      <div style={{ padding: 24 }}>
        <div className="spinner" style={{ margin: 'auto' }} />
      </div>
    );
  }

  const handleFileClick = (file: ChangedFile) => {
    setSelectedFile(file.path);
    if (!fileDiffs[file.path]) {
      postMessage({ type: 'getFileDiff', hash: commitDetail.hash, path: file.path });
    }
  };

  const handleContextAction = (action: string) => {
    switch (action) {
      case 'checkout':
        postMessage({ type: 'checkout', ref: commitDetail.hash });
        break;
      case 'cherry-pick':
        postMessage({ type: 'cherryPick', hash: commitDetail.hash });
        break;
      case 'revert':
        postMessage({ type: 'revert', hash: commitDetail.hash });
        break;
      case 'create-branch':
        const name = prompt('Branch name:');
        if (name) postMessage({ type: 'createBranch', name, from: commitDetail.hash });
        break;
    }
  };

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      {/* Header */}
      <div className="detail-header">
        <div className="detail-hash">{commitDetail.hash}</div>
        <div className="detail-subject">{commitDetail.subject}</div>
        <div className="detail-meta">
          <span>👤 {commitDetail.author}</span>
          <span>📅 {commitDetail.date.slice(0, 10)}</span>
          <span>±{commitDetail.stats.insertions + commitDetail.stats.deletions}</span>
        </div>
        {/* Actions */}
        <div style={{ display: 'flex', gap: 4, marginTop: 8 }}>
          <button className="secondary" style={{ fontSize: 11 }} onClick={() => handleContextAction('checkout')}>Checkout</button>
          <button className="secondary" style={{ fontSize: 11 }} onClick={() => handleContextAction('cherry-pick')}>Cherry-pick</button>
          <button className="secondary" style={{ fontSize: 11 }} onClick={() => handleContextAction('revert')}>Revert</button>
          <button className="secondary" style={{ fontSize: 11 }} onClick={() => handleContextAction('create-branch')}>New Branch</button>
        </div>
      </div>

      {commitDetail.body && (
        <div className="detail-body">{commitDetail.body}</div>
      )}

      {/* File list */}
      <div style={{ overflowY: 'auto', flex: 1 }}>
        <div style={{ padding: '6px 12px', fontSize: 11, color: 'var(--vscode-descriptionForeground)', fontWeight: 600 }}>
          Changed Files ({commitDetail.files.length})
        </div>
        <div className="file-list">
          {commitDetail.files.map(file => (
            <div key={file.path}>
              <div
                className="file-item"
                onClick={() => handleFileClick(file)}
                style={{ background: selectedFile === file.path ? 'var(--vscode-list-activeSelectionBackground)' : undefined }}
              >
                <span className={`file-status-badge ${file.status[0].toUpperCase()}`}>
                  {file.status[0].toUpperCase()}
                </span>
                <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {file.path}
                </span>
                <span style={{ fontSize: 10, color: '#73c991' }}>+{file.insertions}</span>
                <span style={{ fontSize: 10, color: '#f14c4c', marginLeft: 4 }}>-{file.deletions}</span>
              </div>

              {selectedFile === file.path && fileDiffs[file.path] && (
                <DiffView diff={fileDiffs[file.path]} />
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function DiffView({ diff }: { diff: string }) {
  // Simple colored diff rendering
  const lines = diff.split('\n');
  return (
    <div className="diff-container" style={{ margin: '0 8px 4px', border: '1px solid var(--vscode-sideBar-border)' }}>
      {lines.map((line, i) => {
        let bg = 'transparent';
        let color = 'var(--vscode-foreground)';
        if (line.startsWith('+') && !line.startsWith('+++')) {
          bg = 'rgba(115,201,145,0.15)'; color = '#73c991';
        } else if (line.startsWith('-') && !line.startsWith('---')) {
          bg = 'rgba(241,76,76,0.15)'; color = '#f14c4c';
        } else if (line.startsWith('@@')) {
          bg = 'rgba(61,133,230,0.15)'; color = '#3b9fe8';
        } else if (line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('+++') || line.startsWith('---')) {
          color = 'var(--vscode-descriptionForeground)';
        }
        return (
          <div key={i} style={{ background: bg, color, padding: '0 4px', whiteSpace: 'pre', minHeight: 16 }}>
            {line || ' '}
          </div>
        );
      })}
    </div>
  );
}
