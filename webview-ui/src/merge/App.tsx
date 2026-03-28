import React, { useEffect, useState } from 'react';
import { MergeConflict, ExtensionMessage } from '../shared/types';
import { postMessage, onMessage } from '../shared/vscodeApi';

export default function App() {
  const [conflict, setConflict] = useState<MergeConflict | null>(null);
  const [result, setResult] = useState('');
  const [toast, setToast] = useState('');

  useEffect(() => {
    const unsub = onMessage((msg: ExtensionMessage) => {
      switch (msg.type) {
        case 'loadMergeConflict':
          setConflict(msg.conflict);
          setResult(msg.conflict.ours); // Default to ours as starting point
          break;
        case 'operationResult':
          setToast(msg.message);
          setTimeout(() => setToast(''), 3000);
          break;
      }
    });
    return unsub;
  }, []);

  const acceptOurs = () => { if (conflict) setResult(conflict.ours); };
  const acceptTheirs = () => { if (conflict) setResult(conflict.theirs); };
  const acceptBoth = () => { if (conflict) setResult(conflict.ours + '\n' + conflict.theirs); };

  const handleSave = () => {
    if (!conflict) return;
    postMessage({ type: 'saveMergeResult', path: conflict.path, content: result });
  };

  const handleMarkResolved = () => {
    if (!conflict) return;
    postMessage({ type: 'markResolved', path: conflict.path });
  };

  if (!conflict) {
    return (
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        height: '100vh', color: 'var(--vscode-descriptionForeground)',
        fontFamily: 'var(--vscode-font-family)', fontSize: 13,
        flexDirection: 'column', gap: 12,
      }}>
        <div style={{ fontSize: 24 }}>✓</div>
        <div>No merge conflicts detected</div>
      </div>
    );
  }

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', height: '100vh',
      fontFamily: 'var(--vscode-font-family)', fontSize: 12,
      color: 'var(--vscode-foreground)', background: 'var(--vscode-editor-background)',
    }}>
      {/* Toolbar */}
      <div style={{
        display: 'flex', gap: 6, padding: '6px 8px', alignItems: 'center',
        background: 'var(--vscode-sideBar-background)',
        borderBottom: '1px solid var(--vscode-sideBar-border)',
        flexShrink: 0,
      }}>
        <span style={{ fontWeight: 600, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis' }}>
          Merging: {conflict.path}
        </span>
        <button onClick={acceptOurs} className="secondary">Accept Ours</button>
        <button onClick={acceptTheirs} className="secondary">Accept Theirs</button>
        <button onClick={acceptBoth} className="secondary">Accept Both</button>
        <button onClick={handleSave}>Save</button>
        <button onClick={handleMarkResolved} style={{ background: '#264f78' }}>
          Mark Resolved
        </button>
        {toast && <span style={{ fontSize: 11, color: 'var(--vscode-descriptionForeground)' }}>{toast}</span>}
      </div>

      {/* Three-way panes */}
      <div style={{ display: 'flex', flex: '0 0 50%', overflow: 'hidden', borderBottom: '1px solid var(--vscode-sideBar-border)' }}>
        <MergePane title="OURS (HEAD)" content={conflict.ours} accent="#6f9de8" />
        <MergePane title="BASE (Common Ancestor)" content={conflict.base} accent="#a36fe8" />
        <MergePane title="THEIRS (Incoming)" content={conflict.theirs} accent="#e8a36f" />
      </div>

      {/* Result pane */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <div style={{
          padding: '4px 8px', fontSize: 11, fontWeight: 700,
          background: 'var(--vscode-sideBarSectionHeader-background)',
          color: 'var(--vscode-descriptionForeground)', borderBottom: '1px solid var(--vscode-sideBar-border)',
        }}>
          RESULT (Editable)
        </div>
        <textarea
          value={result}
          onChange={e => setResult(e.target.value)}
          style={{
            flex: 1, width: '100%', resize: 'none',
            background: 'var(--vscode-editor-background)',
            color: 'var(--vscode-editor-foreground)',
            border: 'none', outline: 'none',
            fontFamily: 'var(--vscode-editor-font-family, monospace)',
            fontSize: 12, padding: 8, lineHeight: 1.5,
          }}
        />
      </div>
    </div>
  );
}

function MergePane({ title, content, accent }: { title: string; content: string; accent: string }) {
  return (
    <div style={{
      flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden',
      borderRight: '1px solid var(--vscode-sideBar-border)',
    }}>
      <div style={{
        padding: '4px 8px', fontSize: 11, fontWeight: 700, borderBottom: `2px solid ${accent}`,
        background: 'var(--vscode-sideBarSectionHeader-background)',
        color: accent, flexShrink: 0,
      }}>
        {title}
      </div>
      <pre style={{
        flex: 1, overflow: 'auto', margin: 0, padding: 8,
        fontFamily: 'var(--vscode-editor-font-family, monospace)', fontSize: 11,
        whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 1.5,
      }}>
        {content}
      </pre>
    </div>
  );
}
