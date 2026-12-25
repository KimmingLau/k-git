import React, { useMemo, useState } from 'react';
import { buildFileTree } from '../shared/fileTree';
import { t } from '../shared/i18n';
import { ChangedFile } from '../shared/types';
import { Icon, IconButton } from '../shared/ui';
import { postMessage } from '../shared/vscodeApi';
import { formatFullTime } from './format';
import { useStore } from './store';

/** 右侧的详情面板：选中提交的改动文件和提交信息 */
export default function Details() {
  const { commits, selected, detail, comparison, select } = useStore();

  if (comparison) {
    return (
      <div className="log-details">
        <div className="details-title">
          <Icon name="git-compare" />
          <span>{t('{0} compared with the working tree', comparison.hash.slice(0, 7))}</span>
        </div>
        <FileList files={comparison.files} source={`COMPARE:${comparison.hash}`} />
      </div>
    );
  }
  if (selected.length === 0) return <div className="log-details"><div className="log-empty">{t('Select a commit to see its changes')}</div></div>;
  if (selected.length > 1) return <div className="log-details"><div className="log-empty">{t('{0} commits selected', selected.length)}</div></div>;
  if (!detail) return <div className="log-details"><div className="log-empty">{t('Loading…')}</div></div>;

  const jumpTo = (hash: string) => {
    if (!commits.some(commit => commit.hash === hash)) return;
    select([hash]);
    postMessage({ type: 'getCommitDetail', hash });
  };

  return (
    <div className="log-details">
      <FileList files={detail.files} source={detail.hash} />
      <div className="commit-info">
        <div className="commit-subject">{detail.subject}</div>
        {detail.body && <div className="commit-body">{detail.body}</div>}
        <div className="commit-meta">
          <span className="kg-hash">{detail.hash.slice(0, 10)}</span>
          <IconButton icon="copy" title={t('Copy Revision Number')} onClick={() => navigator.clipboard.writeText(detail.hash)} />
          <span>{detail.author}</span>
          <span className="kg-desc">&lt;{detail.authorEmail}&gt;</span>
        </div>
        <div className="commit-meta kg-desc">
          <span>{formatFullTime(detail.timestamp)}</span>
          {detail.parents.length > 0 && (
            <span>
              {detail.parents.length > 1 ? t('Parents:') : t('Parent:')}{' '}
              {detail.parents.map(parent => (
                <a key={parent} className="kg-hash parent-link" onClick={() => jumpTo(parent)}>{parent.slice(0, 7)}</a>
              ))}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/** 改动文件列表，按目录分层 */
function FileList({ files, source }: { files: ChangedFile[]; source: string }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [active, setActive] = useState<string>();
  const rows = useMemo(() => buildFileTree(files, { asTree: true, collapsed }), [files, collapsed]);

  const toggle = (id: string) => setCollapsed(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  if (files.length === 0) return <div className="details-files"><div className="log-empty">{t('No changed files')}</div></div>;

  return (
    <div className="details-files">
      {rows.map(row => row.type === 'folder' ? (
        <div key={row.id} className="kg-row" style={{ ['--depth' as string]: row.depth }} onClick={() => toggle(row.id)}>
          <Icon name={collapsed.has(row.id) ? 'chevron-right' : 'chevron-down'} className="kg-twist" />
          <Icon name="folder" />
          <span className="kg-label">{row.name}</span>
          <span className="kg-desc">{row.items.length === 1 ? t('1 file') : t('{0} files', row.items.length)}</span>
        </div>
      ) : (
        <div
          key={row.id}
          className={`kg-row is-${row.item.status}${active === row.item.path ? ' is-selected' : ''}`}
          style={{ ['--depth' as string]: row.depth }}
          title={row.item.oldPath ? `${row.item.oldPath} → ${row.item.path}` : row.item.path}
          onClick={() => {
            setActive(row.item.path);
            postMessage({ type: 'getFileDiff', hash: source, path: row.item.path });
          }}
        >
          <Icon name="file" />
          <span className="kg-label">{row.name}</span>
          <span className="kg-end">
            {row.item.insertions > 0 && <span className="kg-count-up">+{row.item.insertions}</span>}
            {row.item.deletions > 0 && <span className="kg-count-down">−{row.item.deletions}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}
