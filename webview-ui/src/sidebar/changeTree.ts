import { buildFileTree } from '../../../src/git/fileTree';
import { ChangeEntry } from '../shared/types';

export type GroupId = 'conflicts' | 'changes' | 'untracked';

/** 提交面板列表里的一行：分组标题、目录或文件 */
export type Row =
  | { type: 'group'; id: string; group: GroupId; depth: 0; paths: string[] }
  | { type: 'folder'; id: string; group: GroupId; depth: number; name: string; paths: string[] }
  | { type: 'file'; id: string; group: GroupId; depth: number; name: string; directory: string; entry: ChangeEntry };

export function groupOf(entry: ChangeEntry): GroupId {
  if (entry.kind === 'conflict') return 'conflicts';
  return entry.kind === 'untracked' ? 'untracked' : 'changes';
}

/**
 * 把改动文件排成界面上要显示的行：先按冲突 / 改动 / 未跟踪分组，组内按目录分层或平铺。
 * collapsed 里是被折叠的分组或目录的行 id。
 */
export function buildRows(changes: ChangeEntry[], asTree: boolean, collapsed: Set<string>): Row[] {
  const rows: Row[] = [];
  for (const group of ['conflicts', 'changes', 'untracked'] as GroupId[]) {
    const entries = changes.filter(entry => groupOf(entry) === group);
    if (entries.length === 0) continue;
    rows.push({ type: 'group', id: group, group, depth: 0, paths: entries.map(entry => entry.path) });
    if (collapsed.has(group)) continue;
    for (const row of buildFileTree(entries, { asTree, collapsed, idPrefix: `${group}:`, baseDepth: 1 })) {
      rows.push(row.type === 'folder'
        ? { type: 'folder', id: row.id, group, depth: row.depth, name: row.name, paths: row.items.map(entry => entry.path) }
        : { type: 'file', id: row.id, group, depth: row.depth, name: row.name, directory: row.directory, entry: row.item });
    }
  }
  return rows;
}
