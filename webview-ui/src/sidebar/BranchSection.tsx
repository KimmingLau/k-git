import React from 'react';
import { t } from '../shared/i18n';
import { BranchInfo } from '../shared/types';
import { Icon, IconButton, MenuEntry, useContextMenu } from '../shared/ui';
import { postMessage } from '../shared/vscodeApi';
import { useStore } from './store';

export default function BranchSection() {
  const { branches } = useStore();
  const menu = useContextMenu();
  const local = branches.filter(branch => !branch.isRemote);
  const remote = branches.filter(branch => branch.isRemote);
  const currentName = local.find(branch => branch.isHead)?.name;

  const buildMenu = (branch: BranchInfo): MenuEntry[] => {
    const name = branch.name;
    const items: MenuEntry[] = [
      { label: t('Checkout'), icon: 'check', disabled: branch.isHead, onSelect: () => postMessage({ type: 'checkout', ref: name }) },
      { label: t('New Branch from "{0}"…', name), icon: 'git-branch', onSelect: () => postMessage({ type: 'showCreateBranchInputFrom', from: name }) },
      { label: t('Show Log'), icon: 'git-commit', onSelect: () => postMessage({ type: 'getCommits', branch: name }) },
    ];
    if (!branch.isHead && currentName) {
      items.push(
        'separator',
        { label: t('Merge "{0}" into "{1}"', name, currentName), icon: 'git-merge', onSelect: () => postMessage({ type: 'merge', branch: name }) },
        { label: t('Rebase "{0}" onto "{1}"', currentName, name), icon: 'git-pull-request', onSelect: () => postMessage({ type: 'rebase', branch: name }) },
      );
    }
    // 推送、拉取、强制删除只对本地分支有意义
    if (!branch.isRemote) {
      items.push(
        'separator',
        { label: t('Push'), icon: 'repo-push', onSelect: () => postMessage({ type: 'push', branch: name }) },
        { label: t('Pull'), icon: 'repo-pull', disabled: !branch.upstream, onSelect: () => postMessage({ type: 'pull', branch: name }) },
      );
    }
    items.push('separator', {
      label: t('Delete…'), icon: 'trash', danger: true, disabled: branch.isHead,
      onSelect: () => postMessage({ type: 'deleteBranch', name, remote: branch.isRemote }),
    });
    if (!branch.isRemote) {
      items.push({
        label: t('Force Delete…'), icon: 'trash', danger: true, disabled: branch.isHead,
        onSelect: () => postMessage({ type: 'deleteBranch', name, force: true }),
      });
    }
    return items;
  };

  const renderBranch = (branch: BranchInfo) => (
    <div
      key={branch.name}
      className="kg-row"
      style={{ ['--depth' as string]: 1 }}
      title={branch.lastCommitSubject}
      onClick={() => postMessage({ type: 'getCommits', branch: branch.name })}
      onContextMenu={event => menu.open(event, buildMenu(branch))}
    >
      <Icon name={branch.isHead ? 'star-full' : branch.isRemote ? 'cloud' : 'git-branch'} className={branch.isHead ? 'is-current' : ''} />
      <span className={`kg-label${branch.isHead ? ' is-strong' : ''}`}>{branch.name}</span>
      <span className="kg-end">
        {branch.ahead > 0 && <span className="kg-count-up" title={t('{0} commits to push', branch.ahead)}>↑{branch.ahead}</span>}
        {branch.behind > 0 && <span className="kg-count-down" title={t('{0} commits to pull', branch.behind)}>↓{branch.behind}</span>}
      </span>
    </div>
  );

  return (
    <div className="branch-section">
      <div className="kg-section-title">
        {t('Branches')}
        <span className="kg-spacer" />
        <IconButton icon="repo-fetch" title={t('Fetch All Remotes')} onClick={() => postMessage({ type: 'fetch' })} />
      </div>
      <div className="branch-list">
        {local.length > 0 && <div className="kg-row kg-group-row is-static"><span className="kg-label">{t('Local')}</span></div>}
        {local.map(renderBranch)}
        {remote.length > 0 && <div className="kg-row kg-group-row is-static"><span className="kg-label">{t('Remote')}</span></div>}
        {remote.map(renderBranch)}
      </div>
      {menu.element}
    </div>
  );
}
