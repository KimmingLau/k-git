import React, { useMemo } from 'react';
import { CommitNode } from '../shared/types';

interface Props {
  commit: CommitNode;
  graphWidth: number;
  rowHeight: number;
}

const LANE_WIDTH = 16;
const DOT_RADIUS = 4;

export default function GraphCanvas({ commit, graphWidth, rowHeight }: Props) {
  const { lane, laneColor, mergeLines } = commit;

  const x = (l: number) => l * LANE_WIDTH + LANE_WIDTH / 2;
  const cy = rowHeight / 2;

  return (
    <svg
      width={graphWidth}
      height={rowHeight}
      style={{ display: 'block', overflow: 'visible' }}
    >
      {/* Vertical continuation lines for active lanes (simplified: draw line for own lane) */}
      <line
        x1={x(lane)} y1={0}
        x2={x(lane)} y2={rowHeight}
        stroke={laneColor}
        strokeWidth={1.5}
        opacity={0.7}
      />

      {/* Merge/fork curves */}
      {mergeLines.map((ml, i) => {
        const x1 = x(ml.fromLane);
        const x2 = x(ml.toLane);
        const y1 = cy;
        const y2 = rowHeight;
        const mx = (x1 + x2) / 2;
        return (
          <path
            key={i}
            d={`M ${x1} ${y1} C ${x1} ${y2}, ${x2} ${y1}, ${x2} ${y2}`}
            stroke={laneColor}
            strokeWidth={1.5}
            fill="none"
            opacity={0.7}
          />
        );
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
