import React, { useCallback } from 'react';
import { postMessage } from '../shared/vscodeApi';
import { useStore } from './App';

export default function FilterBar() {
  const { activeBranch, author, search, setFilter, setLoading } = useStore();

  const applyFilter = useCallback(() => {
    setLoading(true);
    postMessage({
      type: 'getCommits',
      branch: activeBranch || undefined,
      author: author || undefined,
      search: search || undefined,
    });
  }, [activeBranch, author, search]);

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') applyFilter();
  };

  const handleReset = () => {
    setFilter({ author: '', search: '' });
    postMessage({ type: 'getCommits', branch: activeBranch || undefined });
  };

  return (
    <div className="filter-bar">
      <span style={{ fontSize: 11, color: 'var(--vscode-descriptionForeground)', flexShrink: 0 }}>
        {activeBranch ? `⎇ ${activeBranch}` : 'All Branches'}
      </span>
      <input
        placeholder="搜索提交..."
        value={search}
        onChange={e => setFilter({ search: e.target.value })}
        onKeyDown={handleKey}
        style={{ flex: 2 }}
      />
      <input
        placeholder="作者"
        value={author}
        onChange={e => setFilter({ author: e.target.value })}
        onKeyDown={handleKey}
        style={{ flex: 1 }}
      />
      <button onClick={applyFilter}>过滤</button>
      <button className="secondary" onClick={handleReset}>重置</button>
    </div>
  );
}
