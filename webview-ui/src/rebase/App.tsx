import React, { useEffect, useMemo, useState } from 'react';
import { findPlanProblem } from '../../../src/git/rebasePlan';
import { formatShortTime } from '../log/format';
import { t } from '../shared/i18n';
import { ExtensionMessage, RebaseAction, RebaseCommit, RebaseStep } from '../shared/types';
import { Button, Icon, IconButton, MenuEntry, useContextMenu } from '../shared/ui';
import { onMessage, postMessage, request } from '../shared/vscodeApi';

/** 列表里的一行：一个提交，以及打算对它做什么 */
interface Row {
  commit: RebaseCommit;
  action: RebaseAction;
  /** 当前的提交说明（用户可能改过） */
  message: string;
}

const ACTIONS: Array<{ action: RebaseAction; icon: string; label: () => string; hint: () => string }> = [
  { action: 'pick', icon: 'check', label: () => t('Pick'), hint: () => t('Keep the commit as it is') },
  { action: 'reword', icon: 'edit', label: () => t('Reword'), hint: () => t('Keep the commit, change its message') },
  { action: 'squash', icon: 'fold-down', label: () => t('Squash'), hint: () => t('Merge into the commit below, keep both messages') },
  { action: 'fixup', icon: 'wrench', label: () => t('Fixup'), hint: () => t('Merge into the commit below, discard this message') },
  { action: 'drop', icon: 'trash', label: () => t('Drop'), hint: () => t('Remove the commit') },
];
const actionInfo = (action: RebaseAction) => ACTIONS.find(candidate => candidate.action === action)!;

/** 界面上从新到旧显示；发给扩展的步骤是从旧到新 */
function toRows(commits: RebaseCommit[], steps: RebaseStep[]): Row[] {
  const byHash = new Map(commits.map(commit => [commit.hash, commit]));
  return steps.map(step => {
    const commit = byHash.get(step.hash)!;
    return { commit, action: step.action, message: step.message ?? commit.message };
  }).reverse();
}

function toSteps(rows: Row[]): RebaseStep[] {
  return [...rows].reverse().map(row => {
    const edited = row.message.trim() !== row.commit.message;
    if (row.action === 'reword') return edited ? { hash: row.commit.hash, action: 'reword', message: row.message } : { hash: row.commit.hash, action: 'pick' };
    if (row.action === 'squash' && edited) return { hash: row.commit.hash, action: 'squash', message: row.message };
    return { hash: row.commit.hash, action: row.action };
  });
}

/** 交互式 Rebase：调整提交的顺序，决定每个提交保留、改说明、并入前一个还是删除 */
export default function App() {
  const [plan, setPlan] = useState<Extract<ExtensionMessage, { type: 'loadRebasePlan' }> | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [selected, setSelected] = useState(0);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dropAt, setDropAt] = useState<number | null>(null);
  const [starting, setStarting] = useState(false);
  const menu = useContextMenu();

  useEffect(() => {
    const unsubscribe = onMessage((message: ExtensionMessage) => {
      if (message.type !== 'loadRebasePlan') return;
      setPlan(message);
      setRows(toRows(message.commits, message.steps));
      setSelected(0);
    });
    postMessage({ type: 'ready' });
    return unsubscribe;
  }, []);

  const steps = useMemo(() => toSteps(rows), [rows]);
  const problem = findPlanProblem(steps);
  const current = rows[selected];

  if (!plan) return <div className="rebase-app"><div className="rebase-notice">{t('No rebase to edit')}</div></div>;

  const update = (index: number, change: Partial<Row>) =>
    setRows(rows.map((row, position) => (position === index ? { ...row, ...change } : row)));

  const setAction = (index: number, action: RebaseAction) => update(index, { action });

  /** 把一行挪到另一个位置，选中状态跟着它走 */
  const move = (from: number, to: number) => {
    if (to < 0 || to >= rows.length || from === to) return;
    const next = [...rows];
    next.splice(to, 0, next.splice(from, 1)[0]);
    setRows(next);
    setSelected(to);
  };

  const openActionMenu = (event: React.MouseEvent, index: number) => {
    event.stopPropagation();
    const anchor = event.currentTarget.getBoundingClientRect();
    const items = ACTIONS.map((item): MenuEntry => ({
      label: item.label(), icon: rows[index].action === item.action ? 'check' : item.icon, onSelect: () => setAction(index, item.action),
    }));
    menu.open({ clientX: anchor.left, clientY: anchor.bottom + 4, preventDefault: () => undefined }, items);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if ((event.target as HTMLElement).tagName === 'TEXTAREA') return;
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step !== 0) {
      event.preventDefault();
      if (event.altKey) move(selected, selected + step);
      else setSelected(Math.max(0, Math.min(rows.length - 1, selected + step)));
    } else if (event.key === 'Delete') {
      setAction(selected, 'drop');
    }
  };

  const start = () => {
    setStarting(true);
    request({ type: 'startRebase', steps })
      .catch(() => { /* 错误已由扩展侧提示 */ })
      .finally(() => setStarting(false));
  };

  const messageEditable = current && current.action !== 'fixup' && current.action !== 'drop';

  return (
    <div className="rebase-app" tabIndex={0} onKeyDown={onKeyDown}>
      <div className="rebase-toolbar">
        {ACTIONS.map(item => (
          <Button
            key={item.action} icon={item.icon} title={item.hint()}
            className={current?.action === item.action ? 'is-set' : ''}
            onClick={() => setAction(selected, item.action)}
          >
            {item.label()}
          </Button>
        ))}
        <span className="rebase-separator" />
        <IconButton icon="arrow-up" title={t('Move Up (Alt+Up)')} disabled={selected === 0} onClick={() => move(selected, selected - 1)} />
        <IconButton icon="arrow-down" title={t('Move Down (Alt+Down)')} disabled={selected === rows.length - 1} onClick={() => move(selected, selected + 1)} />
        <span className="kg-spacer" />
        <Button onClick={() => { setRows(toRows(plan.commits, plan.steps)); setSelected(0); }}>{t('Reset')}</Button>
        <Button onClick={() => postMessage({ type: 'closeView' })}>{t('Cancel')}</Button>
        <Button primary disabled={starting || problem !== undefined} onClick={start}>{t('Start Rebasing')}</Button>
      </div>

      {problem && (
        <div className="rebase-problem">
          <Icon name="warning" />
          {problem === 'squashFirst'
            ? t('The oldest commit cannot be squashed: there is no commit before it to squash into.')
            : t('Every commit is dropped. Keep at least one, or use Reset in the log instead.')}
        </div>
      )}

      <div className="rebase-list">
        <div className="rebase-hint">{t('Newest first. Drag to reorder.')}</div>
        {rows.map((row, index) => {
          const info = actionInfo(row.action);
          const melds = row.action === 'squash' || row.action === 'fixup';
          return (
            <div
              key={row.commit.hash}
              className={`kg-row rebase-row is-${row.action}${index === selected ? ' is-selected' : ''}${dropAt === index && dragFrom !== null && dragFrom !== index ? ' is-drop-target' : ''}`}
              draggable
              onClick={() => setSelected(index)}
              onDragStart={event => { setDragFrom(index); setSelected(index); event.dataTransfer.effectAllowed = 'move'; }}
              onDragOver={event => { event.preventDefault(); setDropAt(index); }}
              onDragEnd={() => { setDragFrom(null); setDropAt(null); }}
              onDrop={event => {
                event.preventDefault();
                if (dragFrom !== null) move(dragFrom, index);
                setDragFrom(null);
                setDropAt(null);
              }}
            >
              <Icon name="gripper" className="rebase-grip" />
              <button className={`rebase-action is-${row.action}`} title={info.hint()} onClick={event => openActionMenu(event, index)}>
                <Icon name={info.icon} />
                {info.label()}
                <Icon name="chevron-down" />
              </button>
              {melds && <Icon name="arrow-down" className="rebase-meld" />}
              <span className="rebase-hash">{row.commit.hash.slice(0, 7)}</span>
              <span className="kg-label" title={row.message}>{row.message.split('\n')[0]}</span>
              {row.commit.pushed && <span className="rebase-pushed" title={t('Already pushed. Changing it means you will have to force push.')}><Icon name="cloud" /></span>}
              <span className="kg-desc rebase-author">{row.commit.author}</span>
              <span className="kg-desc rebase-time">{formatShortTime(row.commit.timestamp)}</span>
            </div>
          );
        })}
      </div>

      <div className="rebase-message">
        <div className="rebase-message-label">
          {t('Commit message')}
          {current && !messageEditable && <span>{current.action === 'drop' ? t('This commit will be removed') : t('This message will be discarded')}</span>}
        </div>
        <textarea
          className="kg-input"
          value={current?.message ?? ''}
          disabled={!messageEditable}
          spellCheck={false}
          onChange={event => {
            // 改了保留提交的说明，就自动标成"改说明"
            const action = current.action === 'pick' ? 'reword' : current.action;
            update(selected, { message: event.target.value, action });
          }}
        />
      </div>
      {menu.element}
    </div>
  );
}
