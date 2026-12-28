import { RefLabel } from '../shared/types';

const KIND_ORDER: Array<RefLabel['kind']> = ['head', 'branch', 'remote', 'tag'];

/** 按重要程度排序：当前位置最前，然后是本地分支、远程分支、tag；同一类保持原来的顺序 */
export function sortRefs(refs: RefLabel[]): RefLabel[] {
  return [...refs].sort((left, right) =>
    Number(right.current) - Number(left.current) || KIND_ORDER.indexOf(left.kind) - KIND_ORDER.indexOf(right.kind));
}
