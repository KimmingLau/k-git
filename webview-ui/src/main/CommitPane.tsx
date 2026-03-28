import React, { useState } from 'react';
import { postMessage } from '../shared/vscodeApi';
import { useStore } from './store';
import { StatusFile } from '../shared/types';

const CONVENTIONAL = ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'chore'];

export default function CommitPane() {
  const {
    files, selectedStagedFile, workingDiff,
    commitMsg, amend, signoff,
    setSelectedStagedFile, setCommitMsg, setAmend, setSignoff,
  } = useStore();

  const staged = files.filter(f => f.staged);
  const unstaged = files.filter(f => !f.staged && f.index !== '?');
  const unversioned = files.filter(f => f.index === '?' || f.working === '?');

  const handleFileClick = (path: string, isStaged: boolean) => {
    setSelectedStagedFile(path);
    postMessage({ type: 'getFileDiff', hash: isStaged ? 'STAGED' : 'UNSTAGED', path });
  };

  const handleCommit = () => {
    if (!commitMsg.trim() || staged.length === 0) return;
    postMessage({ type: 'commit', message: commitMsg.trim(), amend, signoff });
    setCommitMsg('');
  };

  return (
    <div className="commit-pane">
      {/* 左列：文件树 */}
      <div className="commit-file-col">
        <div style={{ flex: 1, overflowY: 'auto' }}>
          <FileSection
            title="Changes"
            count={staged.length + unstaged.length}
            files={[...staged, ...unstaged]}
            selectedPath={selectedStagedFile}
            onFileClick={handleFileClick}
            onToggle={(f) =>
              f.staged
                ? postMessage({ type: 'unstageFile', path: f.path })
                : postMessage({ type: 'stageFile', path: f.path })
            }
            onToggleAll={(allStaged) =>
              allStaged
                ? postMessage({ type: 'unstageAll' })
                : postMessage({ type: 'stageAll' })
            }
          />
          {unversioned.length > 0 && (
            <FileSection
              title="Unversioned Files"
              count={unversioned.length}
              files={unversioned}
              selectedPath={selectedStagedFile}
              onFileClick={handleFileClick}
              onToggle={(f) => postMessage({ type: 'stageFile', path: f.path })}
              onToggleAll={() => unversioned.forEach(f => postMessage({ type: 'stageFile', path: f.path }))}
            />
          )}
        </div>

        {/* 提交消息区 */}
        <div className="commit-form">
          <label className="amend-row">
            <input type="checkbox" checked={amend} onChange={e => setAmend(e.target.checked)} />
            <span>Amend</span>
          </label>

          <textarea
            className="commit-textarea"
            placeholder="Commit Message"
            value={commitMsg}
            onChange={e => setCommitMsg(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) handleCommit(); }}
          />

          {/* Conventional commit 类型 */}
          <div className="conventional-chips">
            {CONVENTIONAL.map(t => (
              <span
                key={t}
                className="chip"
                onClick={() =>
                  setCommitMsg(commitMsg
                    ? `${t}: ${commitMsg.replace(/^\w+:\s*/, '')}`
                    : `${t}: `)
                }
              >{t}</span>
            ))}
          </div>

          <div className="commit-actions">
            <label className="signoff-label">
              <input type="checkbox" checked={signoff} onChange={e => setSignoff(e.target.checked)} />
              Sign-off
            </label>
            <button
              className="btn-secondary"
              onClick={() => {
                postMessage({ type: 'push' });
              }}
            >
              Commit and Push…
            </button>
            <button
              className="btn-primary"
              disabled={!commitMsg.trim() || staged.length === 0}
              onClick={handleCommit}
            >
              {amend ? 'Amend Commit' : 'Commit'}
            </button>
          </div>
        </div>
      </div>

      {/* 右列：Diff 预览 */}
      <div className="commit-diff-col">
        {selectedStagedFile ? (
          workingDiff
            ? <DiffView diff={workingDiff} />
            : <Placeholder text="Loading diff…" />
        ) : (
          <Placeholder text="点击文件查看 Diff" />
        )}
      </div>
    </div>
  );
}

// ─── FileSection ──────────────────────────────────────────────────────────────

function FileSection({
  title, count, files, selectedPath, onFileClick, onToggle, onToggleAll,
}: {
  title: string;
  count: number;
  files: StatusFile[];
  selectedPath: string | null;
  onFileClick: (path: string, staged: boolean) => void;
  onToggle: (f: StatusFile) => void;
  onToggleAll: (allStaged: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const allStaged = files.every(f => f.staged);

  return (
    <div>
      <div className="file-section-header" onClick={() => setExpanded(!expanded)}>
        <span className="caret">{expanded ? '▾' : '▸'}</span>
        <input
          type="checkbox"
          checked={allStaged}
          onChange={() => onToggleAll(allStaged)}
          onClick={e => e.stopPropagation()}
        />
        <span className="section-title">{title}</span>
        <span className="section-count">{count} files</span>
      </div>
      {expanded && files.map(f => (
        <FileRow
          key={f.path}
          file={f}
          selected={selectedPath === f.path}
          onClick={() => onFileClick(f.path, f.staged)}
          onToggle={() => onToggle(f)}
        />
      ))}
    </div>
  );
}

function FileRow({ file, selected, onClick, onToggle }: {
  file: StatusFile;
  selected: boolean;
  onClick: () => void;
  onToggle: () => void;
}) {
  const name = file.path.split('/').pop() ?? file.path;
  const dir = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
  const statusChar = file.index !== ' ' && file.index !== '?' ? file.index : file.working;

  return (
    <div
      className={`file-row${selected ? ' selected' : ''}`}
      onClick={onClick}
    >
      <input
        type="checkbox"
        checked={file.staged}
        onChange={onToggle}
        onClick={e => e.stopPropagation()}
      />
      <span className={`file-icon file-icon-${statusChar}`}>≡</span>
      <span className="file-name">{name}</span>
      {dir && <span className="file-dir">{dir}</span>}
      <span className={`status-char status-${statusChar}`}>{statusChar}</span>
    </div>
  );
}

// ─── DiffView ─────────────────────────────────────────────────────────────────

function DiffView({ diff }: { diff: string }) {
  const lines = diff.split('\n');
  return (
    <div className="diff-view">
      {lines.map((line, i) => {
        let cls = 'diff-line';
        if (line.startsWith('+') && !line.startsWith('+++')) cls += ' diff-add';
        else if (line.startsWith('-') && !line.startsWith('---')) cls += ' diff-del';
        else if (line.startsWith('@@')) cls += ' diff-hunk';
        else if (line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('+++') || line.startsWith('---'))
          cls += ' diff-meta';
        return <div key={i} className={cls}>{line || ' '}</div>;
      })}
    </div>
  );
}

function Placeholder({ text }: { text: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--vscode-descriptionForeground)', fontSize: 12 }}>
      {text}
    </div>
  );
}
