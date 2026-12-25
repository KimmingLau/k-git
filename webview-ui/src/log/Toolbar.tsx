import React, { useEffect, useState } from 'react';
import { t } from '../shared/i18n';
import { LogFilters } from '../shared/types';
import { Button, Icon, IconButton, MenuEntry, useContextMenu } from '../shared/ui';
import RepositorySwitcher from '../shared/RepositorySwitcher';
import { postMessage } from '../shared/vscodeApi';
import { useStore } from './store';

const DATE_RANGES: Array<{ since: string; label: () => string }> = [
  { since: '24 hours ago', label: () => t('Last 24 Hours') },
  { since: '7 days ago', label: () => t('Last 7 Days') },
  { since: '30 days ago', label: () => t('Last 30 Days') },
];

export default function Toolbar() {
  const { filters, branches, commits, userName, loading, repositories, activeRepository } = useStore();
  const [search, setSearch] = useState(filters.search ?? '');
  const menu = useContextMenu();

  // 过滤条件从别处变了（例如在分支列表里点了某个分支），输入框跟着更新
  useEffect(() => setSearch(filters.search ?? ''), [filters.search]);

  const apply = (change: Partial<LogFilters>) => postMessage({ type: 'getCommits', ...filters, ...change });

  // 把菜单显示在按钮正下方
  const openBelow = (event: React.MouseEvent, items: MenuEntry[]) => {
    const anchor = event.currentTarget.getBoundingClientRect();
    menu.open({ clientX: anchor.left, clientY: anchor.bottom + 4, preventDefault: () => undefined }, items);
  };

  const branchItems = (): MenuEntry[] => [
    { label: t('All Branches'), icon: filters.branch ? 'blank' : 'check', onSelect: () => apply({ branch: undefined }) },
    'separator',
    ...branches.map((branch): MenuEntry => ({
      label: branch.name,
      icon: filters.branch === branch.name ? 'check' : branch.isRemote ? 'cloud' : 'git-branch',
      onSelect: () => apply({ branch: branch.name }),
    })),
  ];

  const userItems = (): MenuEntry[] => {
    const authors = [...new Set(commits.map(commit => commit.author))].filter(author => author !== userName).slice(0, 15);
    return [
      { label: t('All Users'), icon: filters.author ? 'blank' : 'check', onSelect: () => apply({ author: undefined }) },
      ...(userName ? [{ label: t('Me ({0})', userName), icon: filters.author === userName ? 'check' : 'account', onSelect: () => apply({ author: userName }) }] : []),
      ...(authors.length > 0 ? ['separator' as const] : []),
      ...authors.map((author): MenuEntry => ({
        label: author, icon: filters.author === author ? 'check' : 'blank', onSelect: () => apply({ author }),
      })),
    ];
  };

  const dateItems = (): MenuEntry[] => [
    { label: t('All Time'), icon: filters.since ? 'blank' : 'check', onSelect: () => apply({ since: undefined }) },
    ...DATE_RANGES.map((range): MenuEntry => ({
      label: range.label(), icon: filters.since === range.since ? 'check' : 'blank', onSelect: () => apply({ since: range.since }),
    })),
  ];

  const dateLabel = DATE_RANGES.find(range => range.since === filters.since)?.label();

  return (
    <div className="log-toolbar">
      <RepositorySwitcher repositories={repositories} active={activeRepository} />
      <div className="log-search">
        <Icon name="search" />
        <input
          className="kg-input"
          placeholder={t('Search commit message or hash')}
          value={search}
          onChange={event => setSearch(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') apply({ search: search.trim() || undefined });
            if (event.key === 'Escape' && search) { setSearch(''); apply({ search: undefined }); }
          }}
        />
        {search && (
          <IconButton icon="close" title={t('Clear')} onClick={() => { setSearch(''); apply({ search: undefined }); }} />
        )}
      </div>
      <Button icon="git-branch" className={filters.branch ? 'is-set' : ''} onClick={event => openBelow(event, branchItems())}>
        {filters.branch ?? t('Branch')}
      </Button>
      <Button icon="account" className={filters.author ? 'is-set' : ''} onClick={event => openBelow(event, userItems())}>
        {filters.author ?? t('User')}
      </Button>
      <Button icon="calendar" className={filters.since ? 'is-set' : ''} onClick={event => openBelow(event, dateItems())}>
        {dateLabel ?? t('Date')}
      </Button>
      {filters.path && (
        <Button
          icon="file" className="is-set" title={t('Showing history of {0}. Click to clear.', filters.path)}
          onClick={() => apply({ path: undefined, lines: undefined })}
        >
          {filters.path.slice(filters.path.lastIndexOf('/') + 1)}
          {filters.lines && ` : ${filters.lines.start}–${filters.lines.end}`}
          <Icon name="close" />
        </Button>
      )}
      <span className="kg-spacer" />
      <IconButton icon={loading ? 'loading codicon-modifier-spin' : 'refresh'} title={t('Refresh')} onClick={() => postMessage({ type: 'ready' })} />
      {menu.element}
    </div>
  );
}
