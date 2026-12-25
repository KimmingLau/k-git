import React from 'react';
import { t } from './i18n';
import { RepositoryInfo } from './types';
import { Button, Icon, MenuEntry, useContextMenu } from './ui';
import { postMessage } from './vscodeApi';

/**
 * 切换当前仓库的按钮：工作区里有多个仓库（多个目录、子模块）时才显示。
 * 切换后提交面板、分支列表和日志都跟着换到那个仓库。
 */
export default function RepositorySwitcher({ repositories, active }: { repositories: RepositoryInfo[]; active?: string }) {
  const menu = useContextMenu();
  if (repositories.length < 2) return null;
  const current = repositories.find(repository => repository.id === active);

  const open = (event: React.MouseEvent) => {
    const anchor = event.currentTarget.getBoundingClientRect();
    const items = repositories.map((repository): MenuEntry => ({
      label: repository.name,
      icon: repository.id === active ? 'check' : 'repo',
      onSelect: () => postMessage({ type: 'selectRepository', id: repository.id }),
    }));
    menu.open({ clientX: anchor.left, clientY: anchor.bottom + 4, preventDefault: () => undefined }, items);
  };

  return (
    <>
      <Button icon="repo" className="kg-repository-switcher" title={current ? t('Repository: {0}', current.id) : t('Switch Repository')} onClick={open}>
        {current?.name ?? t('Switch Repository')}
        <Icon name="chevron-down" />
      </Button>
      {menu.element}
    </>
  );
}
