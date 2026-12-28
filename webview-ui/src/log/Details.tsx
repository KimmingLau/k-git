import React, { useEffect, useMemo, useRef, useState } from 'react';
import { buildFileTree, expandTo } from '../../../src/git/fileTree';
import { t } from '../shared/i18n';
import { ChangedFile, ExtensionMessage } from '../shared/types';
import { Icon, IconButton } from '../shared/ui';
import { onMessage, postMessage } from '../shared/vscodeApi';
import { formatFullTime } from './format';
import RefChip from './RefChip';
import { sortRefs } from './refs';
import { missingDetailHash, useStore } from './store';

/** 详情面板的标题行，右边是关闭按钮（只关详情，不关整个 Log 面板） */
function Title({ icon, text }: { icon: string; text: string }) {
  const setDetailsOpen = useStore(state => state.setDetailsOpen);
  return (
    <div className="details-title">
      <Icon name={icon} />
      <span className="kg-label" title={text}>{text}</span>
      <IconButton icon="close" title={t('Close Details')} onClick={() => setDetailsOpen(false)} />
    </div>
  );
}

/** 右侧的详情面板：选中提交的改动文件、提交信息，以及指向它的全部分支和 tag */
export default function Details() {
  const { commits, selected, detail, comparison, select } = useStore();
  const missingHash = useStore(missingDetailHash);

  // 不管选中的提交是怎么变的（点击、方向键、Ctrl 取消多选、刷新），缺详情就去读取
  useEffect(() => {
    if (missingHash) postMessage({ type: 'getCommitDetail', hash: missingHash });
  }, [missingHash]);

  if (comparison) {
    return (
      <div className="log-details">
        <Title icon="git-compare" text={t('{0} compared with the working tree', comparison.hash.slice(0, 7))} />
        <FileList files={comparison.files} source={`COMPARE:${comparison.hash}`} />
      </div>
    );
  }
  if (selected.length > 1) return <div className="log-details"><Title icon="git-commit" text={t('{0} commits selected', selected.length)} /></div>;
  const title = <Title icon="git-commit" text={selected[0].slice(0, 7)} />;
  if (!detail) return <div className="log-details">{title}<div className="log-empty">{t('Loading…')}</div></div>;

  const commit = commits.find(candidate => candidate.hash === detail.hash);

  const jumpTo = (hash: string) => {
    if (commits.some(commit => commit.hash === hash)) select([hash]);
  };

  return (
    <div className="log-details">
      {title}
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
        {commit && commit.refs.length > 0 && (
          <div className="commit-all-refs">
            {sortRefs(commit.refs).map(ref => <RefChip key={`${ref.kind}:${ref.name}`} label={ref} color={commit.laneColor} />)}
          </div>
        )}
      </div>
    </div>
  );
}

/** 改动文件列表，按目录分层 */
function FileList({ files, source }: { files: ChangedFile[]; source: string }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [active, setActive] = useState<string>();
  const rows = useMemo(() => buildFileTree(files, { asTree: true, collapsed }), [files, collapsed]);

  const activeRowRef = useRef<HTMLDivElement>(null);

  // 在 diff 里切换了文件：选中它，所在的目录折叠着就展开
  useEffect(() => onMessage((message: ExtensionMessage) => {
    if (message.type !== 'selectFile') return;
    setCollapsed(previous => expandTo(previous, message.path));
    setActive(message.path);
  }), []);
  useEffect(() => {
    // 新版浏览器里 scrollIntoView 会返回 Promise，不能直接作为 effect 的返回值
    activeRowRef.current?.scrollIntoView({ block: 'nearest' });
  }, [active]);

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
          ref={active === row.item.path ? activeRowRef : undefined}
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
