import { beforeEach, describe, expect, it } from 'vitest';
import { CommitNode } from '../shared/types';
import { useStore } from './store';

const commit = (hash: string) => ({ hash }) as CommitNode;
const state = () => useStore.getState();

describe('详情面板的显示和关闭', () => {
  beforeEach(() => {
    useStore.setState(useStore.getInitialState(), true);
    state().setCommits([commit('a'), commit('b')], false, {});
  });

  it('默认不显示，只选中提交也不会打开', () => {
    expect(state().detailsOpen).toBe(false);
    state().select(['a']);
    expect(state().detailsOpen).toBe(false);
  });

  it('打开后换选别的提交保持打开，关闭后保留选中的提交', () => {
    state().select(['a']);
    state().setDetailsOpen(true);
    state().select(['b']);
    expect(state().detailsOpen).toBe(true);
    state().setDetailsOpen(false);
    expect(state().detailsOpen).toBe(false);
    expect(state().selected).toEqual(['b']);
  });

  it('没有选中的提交时自动关闭', () => {
    state().select(['a']);
    state().setDetailsOpen(true);
    state().select([]);
    expect(state().detailsOpen).toBe(false);
  });

  it('刷新后选中的提交还在就保持打开，不在了就关闭', () => {
    state().select(['a']);
    state().setDetailsOpen(true);
    state().setCommits([commit('a')], false, {});
    expect(state().detailsOpen).toBe(true);
    state().setCommits([commit('b')], false, {});
    expect(state().detailsOpen).toBe(false);
  });

  it('和工作区比较时打开，没有选中提交的情况下刷新也不关闭', () => {
    state().setComparison('main', []);
    expect(state().detailsOpen).toBe(true);
    state().setCommits([commit('b')], false, {});
    expect(state().detailsOpen).toBe(true);
  });
});
