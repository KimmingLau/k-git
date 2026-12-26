// 扩展和界面共用：界面用它排列文件，扩展用它决定"下一个文件"是哪个

/** 文件列表里的一行：目录或文件 */
export type FileTreeRow<T> =
  | { type: 'folder'; id: string; depth: number; name: string; items: T[] }
  | { type: 'file'; id: string; depth: number; name: string; directory: string; item: T };

interface FolderNode<T> {
  name: string;
  folders: Map<string, FolderNode<T>>;
  files: T[];
}

export interface FileTreeOptions {
  /** true 按目录分层，false 平铺 */
  asTree: boolean;
  /** 被折叠的目录的行 id */
  collapsed: Set<string>;
  /** 行 id 的前缀，同一个列表里有多棵树时用来区分 */
  idPrefix?: string;
  /** 最外层的缩进层级 */
  baseDepth?: number;
}

function splitPath(filePath: string): { directory: string; name: string } {
  const slash = filePath.lastIndexOf('/');
  return slash < 0 ? { directory: '', name: filePath } : { directory: filePath.slice(0, slash), name: filePath.slice(slash + 1) };
}

const byPath = <T extends { path: string }>(left: T, right: T) => left.path.localeCompare(right.path);

/**
 * 把一组带路径的条目排成界面上要显示的行。
 * 按目录分层时，只有一个子目录、没有文件的目录会合并成 a/b 一行。
 */
export function buildFileTree<T extends { path: string }>(items: T[], options: FileTreeOptions): FileTreeRow<T>[] {
  const prefix = options.idPrefix ?? '';
  const baseDepth = options.baseDepth ?? 0;
  if (!options.asTree) {
    return [...items].sort(byPath).map(item => ({
      type: 'file', id: `${prefix}${item.path}`, depth: baseDepth, item, ...splitPath(item.path),
    }));
  }

  const root: FolderNode<T> = { name: '', folders: new Map(), files: [] };
  for (const item of items) {
    let node = root;
    for (const segment of item.path.split('/').slice(0, -1)) {
      let child = node.folders.get(segment);
      if (!child) {
        child = { name: segment, folders: new Map(), files: [] };
        node.folders.set(segment, child);
      }
      node = child;
    }
    node.files.push(item);
  }

  const rows: FileTreeRow<T>[] = [];
  const collect = (node: FolderNode<T>): T[] => [...node.files, ...[...node.folders.values()].flatMap(collect)];
  const append = (node: FolderNode<T>, depth: number, parentPath: string) => {
    for (let folder of [...node.folders.values()].sort((left, right) => left.name.localeCompare(right.name))) {
      let name = folder.name;
      while (folder.files.length === 0 && folder.folders.size === 1) {
        folder = folder.folders.values().next().value as FolderNode<T>;
        name = `${name}/${folder.name}`;
      }
      const folderPath = parentPath ? `${parentPath}/${name}` : name;
      const id = `${prefix}${folderPath}/`;
      rows.push({ type: 'folder', id, depth, name, items: collect(folder) });
      if (!options.collapsed.has(id)) append(folder, depth + 1, folderPath);
    }
    for (const item of [...node.files].sort(byPath)) {
      rows.push({ type: 'file', id: `${prefix}${item.path}`, depth, item, ...splitPath(item.path) });
    }
  };
  append(root, baseDepth, '');
  return rows;
}

/** 展开某个文件所在的各级目录：从折叠的行 id 里去掉它们。fileId 是这个文件的行 id */
export function expandTo(collapsed: Set<string>, fileId: string): Set<string> {
  return new Set([...collapsed].filter(id => !(id.endsWith('/') && fileId.startsWith(id))));
}

/** 全部展开时，文件在界面上从上到下的顺序 */
export function orderFiles<T extends { path: string }>(items: T[], asTree: boolean): T[] {
  return buildFileTree(items, { asTree, collapsed: new Set() }).flatMap(row => (row.type === 'file' ? [row.item] : []));
}
