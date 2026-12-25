import React from 'react';
import { CommitNode } from '../shared/types';

interface Props {
  commit: CommitNode;
  graphWidth: number;
  rowHeight: number;
}

const LANE_WIDTH = 16;
const DOT_RADIUS = 4;

export default function GraphCanvas({ commit, graphWidth, rowHeight }: Props) {
  const { lane, laneColor, mergeLines, passThrough } = commit;

  const x = (l: number) => l * LANE_WIDTH + LANE_WIDTH / 2;
  const cy = rowHeight / 2;

  return (
    <svg
      width={graphWidth}
      height={rowHeight}
      style={{ display: 'block', overflow: 'visible' }}
    >
      {/* Pass-through lines: active lanes that belong to other branches */}
      {passThrough.map(({ lane: ptLane, color }) => (
        <line
          key={`pt-${ptLane}`}
          x1={x(ptLane)} y1={0}
          x2={x(ptLane)} y2={rowHeight}
          stroke={color}
          strokeWidth={1.5}
          opacity={0.7}
        />
      ))}

      {/* Vertical line for this commit's own lane */}
      <line
        x1={x(lane)} y1={0}
        x2={x(lane)} y2={rowHeight}
        stroke={laneColor}
        strokeWidth={1.5}
        opacity={0.7}
      />

      {/* Merge/fork curves */}
      {mergeLines.map((ml, i) => {
        if (ml.type === 'fork') {
          // Convergence: another lane (fromLane) merges into this commit's lane (toLane).
          // Curve from the top of fromLane down to the commit dot (toLane, center).
          return (
            <path
              key={i}
              d={`M ${x(ml.fromLane)} 0 C ${x(ml.fromLane)} ${cy}, ${x(ml.toLane)} 0, ${x(ml.toLane)} ${cy}`}
              stroke={ml.color}
              strokeWidth={1.5}
              fill="none"
              opacity={0.7}
            />
          );
        } else {
          // Merge: this commit (fromLane, center) branches out to a parent lane (toLane, bottom).
          return (
            <path
              key={i}
              d={`M ${x(ml.fromLane)} ${cy} C ${x(ml.fromLane)} ${rowHeight}, ${x(ml.toLane)} ${cy}, ${x(ml.toLane)} ${rowHeight}`}
              stroke={ml.color}
              strokeWidth={1.5}
              fill="none"
              opacity={0.7}
            />
          );
        }
      })}

      {/* Commit dot */}
      <circle
        cx={x(lane)}
        cy={cy}
        r={DOT_RADIUS}
        fill={laneColor}
        stroke="var(--vscode-editor-background)"
        strokeWidth={1.5}
      />
    </svg>
  );
}
