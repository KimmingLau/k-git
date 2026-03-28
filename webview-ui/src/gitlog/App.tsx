import React, { useEffect } from 'react';
import { create } from 'zustand';
import { CommitNode, CommitDetail, BranchInfo, ExtensionMessage } from '../shared/types';
import { postMessage, onMessage } from '../shared/vscodeApi';
import FilterBar from './FilterBar';
import CommitList from './CommitList';
import CommitDetailPanel from './CommitDetail';
import BranchSidebar from './BranchSidebar';

interface GitLogState {
  commits: CommitNode[];
  totalCount: number;
  selectedCommit: CommitNode | null;
  commitDetail: CommitDetail | null;
  fileDiffs: Record<string, string>;
  loading: boolean;
  // 左侧分支面板
  logBranches: BranchInfo[];
  activeBranch: string; // '' 表示 All Branches
  // 过滤条件
  author: string;
  search: string;
  toastMsg: string;

  setCommits: (commits: CommitNode[], totalCount: number) => void;
  setSelected: (commit: CommitNode | null) => void;
  setDetail: (detail: CommitDetail) => void;
  setFileDiff: (path: string, diff: string) => void;
  setLoading: (v: boolean) => void;
  setLogBranches: (branches: BranchInfo[]) => void;
  setActiveBranch: (branch: string) => void;
  setFilter: (filter: Partial<{ author: string; search: string }>) => void;
  setToast: (msg: string) => void;
}

export const useStore = create<GitLogState>((set) => ({
  commits: [],
  totalCount: 0,
  selectedCommit: null,
  commitDetail: null,
  fileDiffs: {},
  loading: false,
  logBranches: [],
  activeBranch: '',
  author: '',
  search: '',
  toastMsg: '',

  setCommits: (commits, totalCount) => set({ commits, totalCount, selectedCommit: null, commitDetail: null }),
  setSelected: (commit) => set({ selectedCommit: commit, commitDetail: null }),
  setDetail: (detail) => set({ commitDetail: detail }),
  setFileDiff: (path, diff) => set(s => ({ fileDiffs: { ...s.fileDiffs, [path]: diff } })),
  setLoading: (loading) => set({ loading }),
  setLogBranches: (logBranches) => set({ logBranches }),
  setActiveBranch: (activeBranch) => set({ activeBranch }),
  setFilter: (filter) => set(filter as Partial<GitLogState>),
  setToast: (toastMsg) => set({ toastMsg }),
}));

export default function App() {
  const { setCommits, setDetail, setFileDiff, setLoading, setToast, setLogBranches, loading, toastMsg } = useStore();

  useEffect(() => {
    const unsub = onMessage((msg: ExtensionMessage) => {
      switch (msg.type) {
        case 'loadCommits':
          setCommits(msg.commits, msg.totalCount);
          break;
        case 'loadLogBranches':
          setLogBranches(msg.branches);
          break;
        case 'loadCommitDetail':
          setDetail(msg.detail);
          break;
        case 'loadFileDiff':
          setFileDiff(msg.path, msg.diff);
          break;
        case 'setLoading':
          setLoading(msg.loading);
          break;
        case 'operationResult':
          setToast(msg.message);
          if (msg.success) setTimeout(() => setToast(''), 3000);
          break;
      }
    });

    // 初始加载：分支列表 + 全量提交（由 refresh() 同时下发）
    postMessage({ type: 'getCommits' });

    return unsub;
  }, []);

  return (
    <div className="git-log-container" style={{ position: 'relative' }}>
      {loading && (
        <div className="loading-overlay">
          <div className="spinner" />
        </div>
      )}
      <FilterBar />
      <div className="log-body">
        {/* 左侧分支列表 */}
        <BranchSidebar />
        {/* 中间提交列表 */}
        <div className="commit-list-panel">
          <CommitList />
        </div>
        {/* 右侧提交详情 */}
        <div className="commit-detail-panel">
          <CommitDetailPanel />
        </div>
      </div>
      {toastMsg && (
        <div className="status-bar">
          <span>{toastMsg}</span>
        </div>
      )}
    </div>
  );
}
