import React, { useState, useRef, useEffect, useCallback } from 'react';
import { postMessage, request } from '../shared/vscodeApi';
import { useStore } from './App';
import { StatusFile, ExtensionMessage } from '../shared/types';

export default function CommitSection() {
  const { files, toast, hunkSelections, lastCommitMessage } = useStore();
  const [msg, setMsg] = useState('');
  const [amend, setAmend] = useState(false);
  const [prevMsg, setPrevMsg] = useState(''); // 保存 amend 前的原始消息
  const [signoff, setSignoff] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [selectedUV, setSelectedUV] = useState<Set<string>>(new Set());
  const lastClickedIdx = useRef<number>(-1);

  // 勾选 amend 时自动填充上一条 commit message
  const toggleAmend = useCallback((checked: boolean) => {
    setAmend(checked);
    if (checked) {
      setPrevMsg(msg);
      postMessage({ type: 'getLastCommitMessage' });
    } else {
      setMsg(prevMsg);
    }
  }, [msg, prevMsg]);

  // 收到 lastCommitMessage 时填充（仅 amend 模式下）
  useEffect(() => {
    if (amend && lastCommitMessage) {
      setMsg(lastCommitMessage);
    }
  }, [lastCommitMessage]);

  // Context menu state
  const [ctxMenu, setCtxMenu] = useState<{
    x: number; y: number;
    file: StatusFile; kind: 'changes' | 'unversioned';
  } | null>(null);
  const closeCtx = useCallback(() => setCtxMenu(null), []);

  const conflicts   = files.filter(f => f.conflict);
  const staged      = files.filter(f => f.staged);
  const unversioned = files.filter(f => f.index === '?' || f.working === '?');
  // Preserve original order from git status — do not sort staged to top
  const changes     = files.filter(f => !f.conflict && f.index !== '?' && f.working !== '?');

  // Keep selectedUV in sync: remove files that are no longer unversioned
  useEffect(() => {
    const uvPaths = new Set(unversioned.map(f => f.path));
    setSelectedUV(prev => {
      const next = new Set([...prev].filter(p => uvPaths.has(p)));
      return next.size === prev.size ? prev : next;
    });
  }, [files]);

  // amend 可以只改提交说明，不要求有暂存的文件
  const canCommit = msg.trim() !== '' && (staged.length > 0 || amend);

  // 提交成功后才清空说明；失败时保留，避免用户重写
  const submit = (type: 'commit' | 'commitAndPush') => {
    if (!canCommit) return;
    request({ type, message: msg.trim(), amend, signoff })
      .then(() => { setMsg(''); setAmend(false); })
      .catch(() => { /* 错误已由扩展侧提示 */ });
  };
  const commit = () => submit('commit');
  const commitAndPush = () => submit('commitAndPush');

  const handleFileToggle = useCallback((idx: number, file: StatusFile, shiftKey: boolean) => {
    const isNewStaged = file.index === 'A';
    if (shiftKey && lastClickedIdx.current >= 0) {
      const start = Math.min(lastClickedIdx.current, idx);
      const end   = Math.max(lastClickedIdx.current, idx);
      const shouldStage = !file.staged;
      changes.slice(start, end + 1).forEach(f => {
        if (shouldStage && !f.staged) {
          postMessage({ type: 'stageFile', path: f.path });
        } else if (!shouldStage && f.staged) {
          postMessage({ type: 'unstageFile', path: f.path, isNew: f.index === 'A' });
        }
      });
    } else {
      if (file.staged) {
        postMessage({ type: 'unstageFile', path: file.path, isNew: isNewStaged });
      } else {
        postMessage({ type: 'stageFile', path: file.path });
      }
    }
    lastClickedIdx.current = idx;
  }, [changes]);

  // ── Changes header state ─────────────────────────────
  const stagedCount = staged.length;
  const changesAllChecked   = changes.length > 0 && stagedCount === changes.length;
  const changesIndeterminate = stagedCount > 0 && stagedCount < changes.length;

  const toggleChangesAll = () => {
    if (changesAllChecked) postMessage({ type: 'unstageAll' });
    else                   postMessage({ type: 'stageAll' });
  };

  // ── Unversioned header state ─────────────────────────
  const uvSelected = [...selectedUV].filter(p => unversioned.some(f => f.path === p)).length;
  const uvAllChecked    = unversioned.length > 0 && uvSelected === unversioned.length;
  const uvIndeterminate = uvSelected > 0 && uvSelected < unversioned.length;

  const toggleUVAll = () => {
    if (uvAllChecked) setSelectedUV(new Set());
    else              setSelectedUV(new Set(unversioned.map(f => f.path)));
  };

  const toggleUVFile = (path: string) => {
    setSelectedUV(prev => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  };

  const stageSelected = () => {
    selectedUV.forEach(path => postMessage({ type: 'intentToAdd', path }));
    setSelectedUV(new Set());
  };

  return (
    <div className="section">
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x} y={ctxMenu.y}
          onClose={closeCtx}
          items={ctxMenu.kind === 'unversioned' ? [
            { label: 'Stage File', onClick: () => { postMessage({ type: 'stageFile', path: ctxMenu.file.path }); } },
            { label: 'Delete',     onClick: () => { postMessage({ type: 'deleteFile', path: ctxMenu.file.path }); } },
          ] : [
            { label: 'Rollback',   onClick: () => { postMessage({ type: 'rollbackFile', path: ctxMenu.file.path, staged: ctxMenu.file.staged }); } },
          ]}
        />
      )}
      <div className="section-header" onClick={() => setExpanded(!expanded)}>
        <span className="caret">{expanded ? '▾' : '▸'}</span>
        <span className="section-title">Commit</span>
        {toast && <span className="toast-inline">{toast}</span>}
      </div>

      {expanded && (
        <>
          <div className="file-list-area">
            {conflicts.length > 0 && (
              <ConflictGroup files={conflicts} />
            )}

            <FileGroup
              title="Changes"
              files={changes}
              allChecked={changesAllChecked}
              indeterminate={changesIndeterminate}
              onToggleAll={toggleChangesAll}
              showStageBtn={false}
            >
              {changes.map((f, idx) => (
                <TrackedFileRow
                  key={f.path} file={f} idx={idx} hunkSelection={hunkSelections[f.path]}
                  onToggle={(shiftKey) => handleFileToggle(idx, f, shiftKey)}
                  onContextMenu={(x, y) => setCtxMenu({ x, y, file: f, kind: 'changes' })}
                />
              ))}
            </FileGroup>

            {unversioned.length > 0 && (
              <FileGroup
                title="Unstaged"
                files={unversioned}
                allChecked={uvAllChecked}
                indeterminate={uvIndeterminate}
                onToggleAll={toggleUVAll}
                showStageBtn={true}
                onStage={stageSelected}
                stageDisabled={uvSelected === 0}
              >
                {unversioned.map(f => (
                  <UnversionedFileRow
                    key={f.path} file={f}
                    checked={selectedUV.has(f.path)}
                    onToggle={() => toggleUVFile(f.path)}
                    onContextMenu={(x, y) => setCtxMenu({ x, y, file: f, kind: 'unversioned' })}
                  />
                ))}
              </FileGroup>
            )}
          </div>

          <div className="commit-form">
            <textarea
              className="commit-input"
              placeholder="Commit Message"
              value={msg}
              onChange={e => setMsg(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) commit(); }}
              rows={3}
            />
            <div className="commit-actions">
              <label className="checkbox-row">
                <input type="checkbox" checked={amend} onChange={e => toggleAmend(e.target.checked)} />
                <span>Amend</span>
              </label>
              <label className="checkbox-row">
                <input type="checkbox" checked={signoff} onChange={e => setSignoff(e.target.checked)} />
                <span>Sign-off</span>
              </label>
              <div style={{ flex: 1 }} />
              <button className="btn-sec" disabled={!canCommit} onClick={commitAndPush}>
                Commit and Push…
              </button>
              <button className="btn-pri" disabled={!canCommit} onClick={commit}>
                {amend ? 'Amend' : 'Commit'}
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Context Menu ─────────────────────────────────────────────────────────────

function ContextMenu({ x, y, items, onClose }: {
  x: number; y: number;
  items: { label: string; onClick: () => void; danger?: boolean }[];
  onClose: () => void;
}) {
  const [hovered, setHovered] = React.useState<string | null>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);
  const [pos, setPos] = React.useState({ left: x, top: y });

  useEffect(() => {
    const close = () => onClose();
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [onClose]);

  useEffect(() => {
    if (!menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    setPos({
      left: x + rect.width > vw ? Math.max(0, x - rect.width) : x,
      top:  y + rect.height > vh ? Math.max(0, y - rect.height) : y,
    });
    menuRef.current.style.visibility = 'visible';
  }, [x, y]);

  return (
    <div ref={menuRef} className="ctx-menu" style={{ left: pos.left, top: pos.top, visibility: 'hidden' }}
      onMouseDown={e => e.stopPropagation()}>
      {items.map((item) => (
        <div
          key={item.label}
          className={`ctx-item${item.danger ? ' danger' : ''}${hovered === item.label ? ' hov' : ''}`}
          onMouseEnter={() => setHovered(item.label)}
          onMouseLeave={() => setHovered(null)}
          onMouseDown={() => { item.onClick(); onClose(); }}
        >
          {item.label}
        </div>
      ))}
    </div>
  );
}

function FileGroup({
  title, files, allChecked, indeterminate, onToggleAll,
  showStageBtn, onStage, stageDisabled, children,
}: {
  title: string;
  files: StatusFile[];
  allChecked: boolean;
  indeterminate: boolean;
  onToggleAll: () => void;
  showStageBtn: boolean;
  onStage?: () => void;
  stageDisabled?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const cbRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (cbRef.current) cbRef.current.indeterminate = indeterminate;
  }, [indeterminate]);

  if (files.length === 0) return null;

  return (
    <div>
      <div className="file-group-header" onClick={() => setOpen(!open)}>
        <span className="caret">{open ? '▾' : '▸'}</span>
        <input
          ref={cbRef}
          type="checkbox"
          checked={allChecked}
          onChange={onToggleAll}
          onClick={e => e.stopPropagation()}
        />
        <span>{title}</span>
        <span className="count">{files.length} files</span>
        {showStageBtn && (
          <button
            className="stage-add-btn"
            title="Stage selected files"
            disabled={stageDisabled}
            onClick={e => { e.stopPropagation(); onStage?.(); }}
          >+</button>
        )}
      </div>
      {open && children}
    </div>
  );
}

// ─── Tracked file row (Changes) ───────────────────────────────────────────────

function TrackedFileRow({
  file, idx, hunkSelection, onToggle, onContextMenu,
}: {
  file: StatusFile;
  idx: number;
  hunkSelection?: { selected: number; total: number };
  onToggle: (shiftKey: boolean) => void;
  onContextMenu: (x: number, y: number) => void;
}) {
  const name = file.path.split('/').pop() ?? file.path;
  const dir  = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
  const statusChar = (file.index !== ' ' && file.index !== '?') ? file.index : file.working;

  // Determine checkbox state based on hunk selection
  let checked = file.staged;
  let indeterminate = false;

  // Only apply hunk selection override for staged files (unstaged files always show unchecked)
  if (file.staged && hunkSelection) {
    const { selected, total } = hunkSelection;
    if (total > 0) {
      if (selected === total) {
        checked = true;
        indeterminate = false;
      } else if (selected === 0) {
        checked = false;
        indeterminate = false;
      } else {
        checked = false;
        indeterminate = true;
      }
    }
  }

  const cbRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (cbRef.current) cbRef.current.indeterminate = indeterminate;
  }, [indeterminate]);

  // intent-to-add: index=' ', working='A' — 新文件已标记但未暂存内容
  const isIntentToAdd = file.index === ' ' && file.working === 'A';
  const diffHash = isIntentToAdd ? 'UNTRACKED' : (file.staged ? 'STAGED' : 'UNSTAGED');

  return (
    <div className="file-row"
      onClick={() => postMessage({ type: 'getFileDiff', hash: diffHash, path: file.path })}
      onContextMenu={e => { e.preventDefault(); onContextMenu(e.clientX, e.clientY); }}
    >
      <input
        ref={cbRef}
        type="checkbox"
        checked={checked}
        onChange={() => {}}
        onClick={e => {
          e.stopPropagation();
          onToggle(e.shiftKey);
        }}
      />
      <span className={`status status-${statusChar}`}>{statusChar}</span>
      <span className="file-name" title={file.path}>{name}</span>
      {dir && <span className="file-dir">{dir}</span>}
    </div>
  );
}

// ─── Conflict group ───────────────────────────────────────────────────────────

function ConflictGroup({ files }: { files: StatusFile[] }) {
  const [open, setOpen] = useState(true);
  return (
    <div>
      <div className="file-group-header conflict-group-header" onClick={() => setOpen(!open)}>
        <span className="caret">{open ? '▾' : '▸'}</span>
        <span>⚠ Conflicts</span>
        <span className="count">{files.length} files</span>
      </div>
      {open && files.map(f => <ConflictFileRow key={f.path} file={f} />)}
    </div>
  );
}

function ConflictFileRow({ file }: { file: StatusFile }) {
  const name = file.path.split('/').pop() ?? file.path;
  const dir  = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';
  return (
    <div
      className="file-row"
      title="Click to open Merge Editor"
      onClick={() => postMessage({ type: 'openMergeForFile', path: file.path })}
    >
      <span className="status status-U">U</span>
      <span className="file-name" title={file.path}>{name}</span>
      {dir && <span className="file-dir">{dir}</span>}
    </div>
  );
}

// ─── Unversioned file row ─────────────────────────────────────────────────────

function UnversionedFileRow({ file, checked, onToggle, onContextMenu }: {
  file: StatusFile;
  checked: boolean;
  onToggle: () => void;
  onContextMenu: (x: number, y: number) => void;
}) {
  const name = file.path.split('/').pop() ?? file.path;
  const dir  = file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : '';

  return (
    <div
      className="file-row"
      onClick={() => postMessage({ type: 'getFileDiff', hash: 'UNTRACKED', path: file.path })}
      onContextMenu={e => { e.preventDefault(); onContextMenu(e.clientX, e.clientY); }}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={() => {}}
        onClick={e => { e.stopPropagation(); onToggle(); }}
      />
      <span className="status status-?">?</span>
      <span className="file-name" title={file.path}>{name}</span>
      {dir && <span className="file-dir">{dir}</span>}
    </div>
  );
}
