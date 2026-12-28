import React from 'react';
import { RefLabel } from '../shared/types';
import { Chip } from '../shared/ui';
import { laneColor } from './Graph';

const REF_ICONS: Record<RefLabel['kind'], string> = { branch: 'git-branch', remote: 'cloud', tag: 'tag', head: 'target' };

/** 一个分支或 tag 的标签，颜色和提交所在的图线一致；名字太长时显示省略号 */
export default function RefChip({ label, color }: { label: RefLabel; color: number }) {
  return (
    <Chip
      icon={REF_ICONS[label.kind]}
      lane={laneColor(color)}
      kind={label.current ? 'head' : label.kind === 'tag' ? 'tag' : undefined}
      title={label.name}
    >
      {label.name}
    </Chip>
  );
}
