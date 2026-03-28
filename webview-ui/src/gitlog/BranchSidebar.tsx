import React, { useState, useEffect, useRef, useCallback } from 'react';
import { postMessage } from '../shared/vscodeApi';
import { useStore } from './App';
import { BranchInfo } from '../shared/types';

interface ContextMenuState {
  branch: BranchInfo;
  x: number;
  y: number;
}

export default function BranchSidebar() {
  const { logBranches, activeBranch, setActiveBranch, setLoading, setToast } = useStore();
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);

  const local = logBranches.filter(b => !b.isRemote);
  const remote = logBranches.filter(b => b.isRemote);

  // 点击空白处关闭右键菜单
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

  const handleDoubleClick = (branch: string) => {
    setActiveBranch(branch);
    setLoading(true);
    postMessage({ type: 'getCommits', branch: branch || undefined });
  };

  const handleContextMenu = (e: React.MouseEvent, branch: BranchInfo) => {
    e.preventDefault();
    e.stopPropagation();
    setCtxMenu({ branch, x: e.clientX, y: e.clientY });
  };

  // 执行右键菜单操作，结果通过 operationResult 消息反馈
  const handleAction = useCallback((action: string, branch: BranchInfo) => {
    setCtxMenu(null);
    switch (action) {
      case 'checkout':
        postMessage({ type: 'checkout', ref: branch.name });
        break;
      case 'new-branch': {
        const name = prompt(`从 "${branch.name}" 创建新分支，请输入分支名：`);
        if (name?.trim()) postMessage({ type: 'createBranch', name: name.trim(), from: branch.name });
        break;
      }
      case 'merge':
        if (confirm(`将 "${branch.name}" 合并到当前分支？`))
          postMessage({ type: 'merge', branch: branch.name });
        break;
      case 'rebase':
        if (confirm(`将当前分支 rebase 到 "${branch.name}"？`))
          postMessage({ type: 'rebase', branch: branch.name });
        break;
      case 'push':
        postMessage({ type: 'push', branch: branch.name });
        break;
      case 'pull':
        postMessage({ type: 'pull', branch: branch.name });
        break;
      case 'delete': {
        const force = confirm(`删除分支 "${branch.name}"？\n（确定=普通删除，本页关闭后可选强制删除）`);
        if (force) postMessage({ type: 'deleteBranch', name: branch.name, force: false });
        break;
      }
      case 'delete-force':
        if (confirm(`强制删除分支 "${branch.name}"？此操作不可恢复！`))
          postMessage({ type: 'deleteBranch', name: branch.name, force: true });
        break;
    }
  }, []);

  return (
    <div style={{
      width: 200,
      flexShrink: 0,
      borderRight: '1px solid var(--vscode-sideBar-border)',
      display: 'flex',
      flexDirection: 'column',
      overflow: 'hidden',
      background: 'var(--vscode-sideBar-background)',
      position: 'relative',
    }}>
      <div style={{
        padding: '4px 8px',
        fontSize: 11,
        fontWeight: 700,
        color: 'var(--vscode-descriptionForeground)',
        borderBottom: '1px solid var(--vscode-sideBar-border)',
        userSelect: 'none',
        letterSpacing: '0.04em',
        flexShrink: 0,
      }}>
        BRANCHES
      </div>

      <div style={{ overflowY: 'auto', flex: 1 }}>
        {/* All Branches 入口（无右键菜单） */}
        <BranchItem
          label="All Branches"
          isActive={activeBranch === ''}
          isHead={false}
          ahead={0}
          behind={0}
          onDoubleClick={() => handleDoubleClick('')}
          onContextMenu={null}
        />

        {/* 本地分支 */}
        {local.length > 0 && <GroupHeader title="LOCAL" />}
        {local.map(b => (
          <BranchItem
            key={b.name}
            label={b.name}
            isActive={activeBranch === b.name}
            isHead={b.isHead}
            ahead={b.ahead}
            behind={b.behind}
            onDoubleClick={() => handleDoubleClick(b.name)}
            onContextMenu={e => handleContextMenu(e, b)}
          />
        ))}

        {/* 远端分支 */}
        {remote.length > 0 && <GroupHeader title="REMOTE" />}
        {remote.map(b => (
          <BranchItem
            key={b.name}
            label={b.name}
            isActive={activeBranch === b.name}
            isHead={false}
            ahead={0}
            behind={0}
            onDoubleClick={() => handleDoubleClick(b.name)}
            onContextMenu={e => handleContextMenu(e, b)}
          />
        ))}
      </div>

      {/* 右键浮层菜单 */}
      {ctxMenu && (
        <ContextMenu
          branch={ctxMenu.branch}
          x={ctxMenu.x}
          y={ctxMenu.y}
          onAction={handleAction}
          onClose={() => setCtxMenu(null)}
        />
      )}
    </div>
  );
}

// ─── 右键菜单 ────────────────────────────────────────────────────────────────

interface ContextMenuProps {
  branch: BranchInfo;
  x: number;
  y: number;
  onAction: (action: string, branch: BranchInfo) => void;
  onClose: () => void;
}

function ContextMenu({ branch, x, y, onAction, onClose }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);

  // 防止菜单超出视口底部
  useEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.bottom > window.innerHeight) {
      el.style.top = `${y - rect.height}px`;
    }
    if (rect.right > window.innerWidth) {
      el.style.left = `${x - rect.width}px`;
    }
  }, [x, y]);

  const items: Array<{ key: string; label: string; danger?: boolean; dividerBefore?: boolean } | 'divider'> = [
    { key: 'checkout', label: `Checkout "${branch.name}"` },
    { key: 'new-branch', label: `New Branch from "${branch.name}"` },
    'divider',
    { key: 'merge', label: `Merge "${branch.name}" into Current` },
    { key: 'rebase', label: `Rebase Current onto "${branch.name}"` },
    'divider',
    { key: 'push', label: `Push "${branch.name}"` },
    { key: 'pull', label: `Pull "${branch.name}"` },
    'divider',
    { key: 'delete', label: `Delete "${branch.name}"`, danger: true },
    { key: 'delete-force', label: `Force Delete "${branch.name}"`, danger: true },
  ];

  return (
    <div
      ref={menuRef}
      onClick={e => e.stopPropagation()}
      style={{
        position: 'fixed',
        top: y,
        left: x,
        zIndex: 9999,
        background: 'var(--vscode-menu-background, #252526)',
        border: '1px solid var(--vscode-menu-border, #454545)',
        borderRadius: 4,
        boxShadow: '0 4px 16px rgba(0,0,0,0.4)',
        minWidth: 240,
        padding: '4px 0',
        fontSize: 12,
        color: 'var(--vscode-menu-foreground, #cccccc)',
      }}
    >
      {/* 分支名标题 */}
      <div style={{
        padding: '4px 12px 6px',
        fontSize: 11,
        color: 'var(--vscode-descriptionForeground)',
        borderBottom: '1px solid var(--vscode-menu-separatorBackground, #454545)',
        marginBottom: 2,
        userSelect: 'none',
      }}>
        ⎇ {branch.name}
      </div>

      {items.map((item, i) => {
        if (item === 'divider') {
          return (
            <div key={i} style={{
              height: 1,
              background: 'var(--vscode-menu-separatorBackground, #454545)',
              margin: '3px 0',
            }} />
          );
        }
        return (
          <MenuItem
            key={item.key}
            label={item.label}
            danger={item.danger}
            onClick={() => onAction(item.key, branch)}
          />
        );
      })}
    </div>
  );
}

function MenuItem({ label, danger, onClick }: {
  label: string;
  danger?: boolean;
  onClick: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        padding: '5px 12px',
        cursor: 'pointer',
        color: danger
          ? (hovered ? '#fff' : '#f88')
          : (hovered ? 'var(--vscode-menu-selectionForeground, #fff)' : 'var(--vscode-menu-foreground, #ccc)'),
        background: hovered
          ? (danger ? '#c0392b' : 'var(--vscode-menu-selectionBackground, #094771)')
          : 'transparent',
        userSelect: 'none',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
      }}
    >
      {label}
    </div>
  );
}

// ─── 辅助组件 ────────────────────────────────────────────────────────────────

function GroupHeader({ title }: { title: string }) {
  return (
    <div style={{
      padding: '6px 8px 2px',
      fontSize: 10,
      fontWeight: 700,
      color: 'var(--vscode-descriptionForeground)',
      letterSpacing: '0.08em',
      userSelect: 'none',
    }}>
      {title}
    </div>
  );
}

function BranchItem({ label, isActive, isHead, ahead, behind, onDoubleClick, onContextMenu }: {
  label: string;
  isActive: boolean;
  isHead: boolean;
  ahead: number;
  behind: number;
  onDoubleClick: () => void;
  onContextMenu: ((e: React.MouseEvent) => void) | null;
}) {
  return (
    <div
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu ?? undefined}
      title={onContextMenu ? '双击查看历史，右键显示操作菜单' : '双击查看所有分支历史'}
      style={{
        display: 'flex',
        alignItems: 'center',
        padding: '4px 8px',
        gap: 5,
        cursor: 'pointer',
        fontSize: 12,
        borderLeft: isActive
          ? '2px solid var(--vscode-focusBorder, #007fd4)'
          : '2px solid transparent',
        background: isActive
          ? 'var(--vscode-list-activeSelectionBackground)'
          : 'transparent',
        color: isActive
          ? 'var(--vscode-list-activeSelectionForeground)'
          : 'var(--vscode-foreground)',
      }}
      onMouseEnter={e => {
        if (!isActive) (e.currentTarget as HTMLElement).style.background = 'var(--vscode-list-hoverBackground)';
      }}
      onMouseLeave={e => {
        if (!isActive) (e.currentTarget as HTMLElement).style.background = 'transparent';
      }}
    >
      <span style={{ color: isHead ? '#73c991' : 'var(--vscode-descriptionForeground)', fontSize: 11, flexShrink: 0 }}>
        {isHead ? '★' : '⎇'}
      </span>
      <span style={{
        flex: 1,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontWeight: isHead ? 600 : 400,
      }}>
        {label}
      </span>
      {ahead > 0 && <span style={{ fontSize: 10, color: '#73c991', flexShrink: 0 }}>↑{ahead}</span>}
      {behind > 0 && <span style={{ fontSize: 10, color: '#f14c4c', flexShrink: 0 }}>↓{behind}</span>}
    </div>
  );
}
