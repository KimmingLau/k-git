import React, { useState, useEffect, useRef } from 'react';
import { postMessage } from '../shared/vscodeApi';
import { useStore } from './App';
import { BranchInfo } from '../shared/types';

interface CtxMenu { branch: BranchInfo; x: number; y: number; }

export default function BranchSection() {
  const { branches } = useStore();
  const [expanded, setExpanded] = useState(true);
  const [ctxMenu, setCtxMenu] = useState<CtxMenu | null>(null);

  const local = branches.filter(b => !b.isRemote);
  const remote = branches.filter(b => b.isRemote);

  useEffect(() => {
    if (!ctxMenu) return;
    const close = () => setCtxMenu(null);
    window.addEventListener('click', close);
    window.addEventListener('contextmenu', close);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('contextmenu', close);
    };
  }, [ctxMenu]);

  const onCtx = (e: React.MouseEvent, b: BranchInfo) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({ branch: b, x: e.clientX, y: e.clientY });
  };

  const doAction = (action: string, b: BranchInfo) => {
    setCtxMenu(null);
    switch (action) {
      case 'checkout': postMessage({ type: 'checkout', ref: b.name }); break;
      case 'new-branch': {
        postMessage({ type: 'showCreateBranchInputFrom', from: b.name });
        break;
      }
      case 'merge':
        if (confirm(`合并 "${b.name}" 到当前分支？`))
          postMessage({ type: 'merge', branch: b.name });
        break;
      case 'rebase':
        if (confirm(`将当前分支 rebase 到 "${b.name}"？`))
          postMessage({ type: 'rebase', branch: b.name });
        break;
      case 'push': postMessage({ type: 'push', branch: b.name }); break;
      case 'pull': postMessage({ type: 'pull', branch: b.name }); break;
      case 'delete':
        if (confirm(`删除分支 "${b.name}"？`))
          postMessage({ type: 'deleteBranch', name: b.name, force: false });
        break;
      case 'delete-force':
        if (confirm(`强制删除 "${b.name}"？不可撤销！`))
          postMessage({ type: 'deleteBranch', name: b.name, force: true });
        break;
      case 'log':
        // 打开 Log 面板并过滤到该分支
        postMessage({ type: 'getCommits', branch: b.name });
        break;
    }
  };

  return (
    <div className="section">
      <div className="section-header" onClick={() => setExpanded(!expanded)}>
        <span className="caret">{expanded ? '▾' : '▸'}</span>
        <span className="section-title">Branches</span>
        <button
          className="icon-btn"
          title="Fetch All"
          onClick={e => { e.stopPropagation(); postMessage({ type: 'fetch', all: true }); }}
        >↓</button>
      </div>

      {expanded && (
        <>
          {local.length > 0 && <GroupLabel label="LOCAL BRANCHES" />}
          {local.map(b => (
            <BranchRow key={b.name} branch={b}
              onClick={() => doAction('log', b)}
              onContextMenu={e => onCtx(e, b)}
            />
          ))}
          {remote.length > 0 && <GroupLabel label="REMOTE BRANCHES" />}
          {remote.map(b => (
            <BranchRow key={b.name} branch={b}
              onClick={() => doAction('log', b)}
              onContextMenu={e => onCtx(e, b)}
            />
          ))}
        </>
      )}

      {/* 右键菜单 */}
      {ctxMenu && (
        <ContextMenu
          branch={ctxMenu.branch}
          currentBranch={branches.find(b => b.isHead)?.name ?? 'current'}
          x={ctxMenu.x}
          y={ctxMenu.y}
          onAction={doAction}
        />
      )}
    </div>
  );
}

function GroupLabel({ label }: { label: string }) {
  return (
    <div className="group-label">{label}</div>
  );
}

function BranchRow({ branch, onClick, onContextMenu }: {
  branch: BranchInfo;
  onClick: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}) {
  return (
    <div
      className={`branch-row${branch.isHead ? ' current' : ''}`}
      onClick={onClick}
      onContextMenu={onContextMenu}
      title="单击查看提交历史，右键更多操作"
    >
      <span className="branch-icon">{branch.isHead ? '★' : '⎇'}</span>
      <span className="branch-name">{branch.name}</span>
      {branch.ahead > 0 && <span className="ahead">↑{branch.ahead}</span>}
      {branch.behind > 0 && <span className="behind">↓{branch.behind}</span>}
      <span className="branch-date">{branch.lastCommitDate}</span>
    </div>
  );
}

function ContextMenu({ branch, currentBranch, x, y, onAction }: {
  branch: BranchInfo; currentBranch: string; x: number; y: number;
  onAction: (a: string, b: BranchInfo) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.bottom > window.innerHeight) el.style.top = `${y - rect.height}px`;
    if (rect.right > window.innerWidth)   el.style.left = `${x - rect.width}px`;
  }, [x, y]);

  const items: Array<{ key: string; label: string; danger?: boolean } | '---'> = [
    { key: 'checkout',    label: `Checkout "${branch.name}"` },
    { key: 'new-branch',  label: `New Branch from "${branch.name}"` },
    '---',
    { key: 'log',         label: `Show Log for "${branch.name}"` },
    '---',
    { key: 'merge',       label: `Merge "${branch.name}" into "${currentBranch}"` },
    { key: 'rebase',      label: `Rebase "${currentBranch}" onto "${branch.name}"` },
    '---',
    { key: 'push',        label: `Push "${branch.name}"` },
    { key: 'pull',        label: `Pull "${branch.name}"` },
    '---',
    { key: 'delete',       label: `Delete "${branch.name}"` },
    { key: 'delete-force', label: `Force Delete "${branch.name}"` },
  ];

  return (
    <div
      ref={ref}
      className="ctx-menu"
      style={{ top: y, left: x }}
      onClick={e => e.stopPropagation()}
    >
      <div className="ctx-menu-title">⎇ {branch.name}</div>
      {items.map((item, i) =>
        item === '---'
          ? <div key={i} className="ctx-sep" />
          : <CtxItem key={item.key} label={item.label} danger={item.danger}
              onClick={() => onAction(item.key, branch)} />
      )}
    </div>
  );
}

function CtxItem({ label, danger, onClick }: { label: string; danger?: boolean; onClick: () => void }) {
  const [hov, setHov] = useState(false);
  return (
    <div
      className={`ctx-item${danger ? ' danger' : ''}${hov ? ' hov' : ''}`}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      onClick={onClick}
    >
      {label}
    </div>
  );
}
