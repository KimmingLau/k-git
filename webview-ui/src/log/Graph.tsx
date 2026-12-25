import React from 'react';
import { CommitNode } from '../shared/types';

export const LANE_WIDTH = 16;
const LANE_COLOR_COUNT = 6;

/** 颜色编号 → 设计变量里的图线颜色 */
export function laneColor(index: number): string {
  return `var(--kg-lane-${(index % LANE_COLOR_COUNT) + 1})`;
}

/** 图需要多宽才能放下所有用到的列 */
export function graphWidth(commits: CommitNode[]): number {
  let maxLane = 0;
  for (const commit of commits) {
    maxLane = Math.max(maxLane, commit.lane);
    for (const line of commit.passThrough) maxLane = Math.max(maxLane, line.lane);
    for (const line of commit.mergeLines) maxLane = Math.max(maxLane, line.fromLane, line.toLane);
  }
  return (maxLane + 1) * LANE_WIDTH + 8;
}

/** 一个提交所在行的那一小段图 */
export default function Graph({ commit, width, height, isFirst }: { commit: CommitNode; width: number; height: number; isFirst: boolean }) {
  const x = (lane: number) => lane * LANE_WIDTH + LANE_WIDTH / 2 + 2;
  const middle = height / 2;
  const own = laneColor(commit.laneColor);
  const cx = x(commit.lane);
  // 这条线是从上面延续下来的吗：列表第一行，或者这是一个分支头（上面没有子提交），就不画上半段
  const hasLineAbove = !isFirst && !commit.startsLane;
  const hasLineBelow = commit.parents.length > 0;

  return (
    <svg className="kg-graph" width={width} height={height}>
      {commit.passThrough.map(line => (
        <line key={`pass-${line.lane}`} x1={x(line.lane)} y1={0} x2={x(line.lane)} y2={height} stroke={laneColor(line.color)} />
      ))}
      {hasLineAbove && <line x1={cx} y1={0} x2={cx} y2={middle} stroke={own} />}
      {hasLineBelow && <line x1={cx} y1={middle} x2={cx} y2={height} stroke={own} />}
      {commit.mergeLines.map((line, index) => line.type === 'fork'
        // 另一列的线从上方汇合到这个提交
        ? <path key={index} d={`M ${x(line.fromLane)} 0 C ${x(line.fromLane)} ${middle}, ${x(line.toLane)} 0, ${x(line.toLane)} ${middle}`} stroke={laneColor(line.color)} />
        // 从这个提交连向下方另一列的父提交
        : <path key={index} d={`M ${x(line.fromLane)} ${middle} C ${x(line.fromLane)} ${height}, ${x(line.toLane)} ${middle}, ${x(line.toLane)} ${height}`} stroke={laneColor(line.color)} />)}
      {commit.isHead
        ? <circle className="is-head" cx={cx} cy={middle} r={6} style={{ fill: own }} />
        : <circle cx={cx} cy={middle} r={4.5} stroke={own} />}
    </svg>
  );
}
