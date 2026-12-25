import { ChangeEntry } from '../shared/types';

export type GroupId = 'conflicts' | 'changes' | 'untracked';

/** 提交面板列表里的一行：分组标题、目录或文件 */
export type Row =
  | { type: 'group'; id: string; group: GroupId; depth: 0; paths: string[] }
  | { type: 'folder'; id: string; group: GroupId; depth: number; name: string; paths: string[] }
  | { type: 'file'; id: string; group: GroupId; depth: number; name: string; directory: string; entry: ChangeEntry };

interface FolderNode {
  name: string;
  folders: Map<string, FolderNode>;
  files: ChangeEntry[];
}

function groupOf(entry: ChangeEntry): GroupId {
  if (entry.kind === 'conflict') return 'conflicts';
  return entry.kind === 'untracked' ? 'untracked' : 'changes';
}

function splitPath(filePath: string): { directory: string; name: string } {
  const slash = filePath.lastIndexOf('/');
  return slash < 0 ? { directory: '', name: filePath } : { directory: filePath.slice(0, slash), name: filePath.slice(slash + 1) };
}

/**
 * 把改动文件排成界面上要显示的行。
 * asTree 为 true 时按目录分层（只有一个子目录的目录会合并成 a/b 一行），否则平铺。
 * collapsed 里是被折叠的分组或目录的行 id。
 */
export function buildRows(changes: ChangeEntry[], asTree: boolean, collapsed: Set<string>): Row[] {
  const rows: Row[] = [];
  for (const group of ['conflicts', 'changes', 'untracked'] as GroupId[]) {
    const entries = changes.filter(entry => groupOf(entry) === group);
    if (entries.length === 0) continue;
    rows.push({ type: 'group', id: group, group, depth: 0, paths: entries.map(entry => entry.path) });
    if (collapsed.has(group)) continue;

    if (!asTree) {
      for (const entry of [...entries].sort((left, right) => left.path.localeCompare(right.path))) {
        rows.push({ type: 'file', id: `${group}:${entry.path}`, group, depth: 1, entry, ...splitPath(entry.path) });
      }
      continue;
    }

    const root: FolderNode = { name: '', folders: new Map(), files: [] };
    for (const entry of entries) {
      const segments = entry.path.split('/');
      let node = root;
      for (const segment of segments.slice(0, -1)) {
        let child = node.folders.get(segment);
        if (!child) {
          child = { name: segment, folders: new Map(), files: [] };
          node.folders.set(segment, child);
        }
        node = child;
      }
      node.files.push(entry);
    }
    appendFolder(rows, root, group, 1, '', collapsed);
  }
  return rows;
}

function collectPaths(node: FolderNode): string[] {
  return [...node.files.map(entry => entry.path), ...[...node.folders.values()].flatMap(collectPaths)];
}

function appendFolder(rows: Row[], node: FolderNode, group: GroupId, depth: number, prefix: string, collapsed: Set<string>): void {
  const folders = [...node.folders.values()].sort((left, right) => left.name.localeCompare(right.name));
  for (let folder of folders) {
    // 目录里只有一个子目录、没有文件时，合并显示成 a/b
    let name = folder.name;
    while (folder.files.length === 0 && folder.folders.size === 1) {
      folder = folder.folders.values().next().value as FolderNode;
      name = `${name}/${folder.name}`;
    }
    const folderPath = prefix ? `${prefix}/${name}` : name;
    const id = `${group}:${folderPath}/`;
    rows.push({ type: 'folder', id, group, depth, name, paths: collectPaths(folder) });
    if (!collapsed.has(id)) appendFolder(rows, folder, group, depth + 1, folderPath, collapsed);
  }
  for (const entry of [...node.files].sort((left, right) => left.path.localeCompare(right.path))) {
    rows.push({ type: 'file', id: `${group}:${entry.path}`, group, depth, entry, ...splitPath(entry.path) });
  }
}
