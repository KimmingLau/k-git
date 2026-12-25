import * as fs from 'fs';
import * as path from 'path';
import { GitRunner } from './GitRunner';

/** 一个被插件管理的 git 仓库 */
export interface Repository {
  /** 仓库标识：根目录的绝对路径，统一用正斜杠 */
  id: string;
  /** 仓库根目录（操作系统格式的路径） */
  root: string;
  /** 仓库的 .git 目录（子模块和 worktree 的 .git 目录不在根目录下） */
  gitDir: string;
  /** 显示用的名字：根目录的文件夹名 */
  name: string;
  git: GitRunner;
}

/** 负责找出工作区里的所有 git 仓库，并记住当前操作的是哪一个 */
export class RepositoryManager {
  private repositories = new Map<string, Repository>();
  private activeId?: string;

  /**
   * 在给定的文件夹里找仓库：文件夹自己所在的仓库、它的直接子目录里的仓库、以及这些仓库的子模块。
   * 会替换掉之前找到的结果。
   */
  async discover(folders: string[]): Promise<void> {
    const found = new Map<string, Repository>();
    const candidates = folders.flatMap(folder => [folder, ...listSubdirectories(folder)]);
    for (const candidate of candidates) {
      const repository = await openRepository(candidate);
      if (!repository || found.has(repository.id)) continue;
      found.set(repository.id, repository);
      for (const submodulePath of await listSubmodulePaths(repository)) {
        const submodule = await openRepository(path.join(repository.root, submodulePath));
        if (submodule) found.set(submodule.id, submodule);
      }
    }
    this.repositories = found;
    if (!this.activeId || !found.has(this.activeId)) {
      this.activeId = found.keys().next().value;
    }
  }

  get all(): Repository[] {
    return [...this.repositories.values()];
  }

  /** 当前操作的仓库；一个仓库都没有时是 undefined */
  get active(): Repository | undefined {
    return this.activeId ? this.repositories.get(this.activeId) : undefined;
  }

  get(id: string): Repository | undefined {
    return this.repositories.get(id);
  }

  setActive(id: string): void {
    if (this.repositories.has(id)) this.activeId = id;
  }

  /** 找出包含某个文件的仓库；嵌套仓库时取最里层的那个 */
  findByFile(filePath: string): Repository | undefined {
    const normalized = toSlash(filePath).toLowerCase();
    return this.all
      .filter(repository => normalized.startsWith(`${repository.id.toLowerCase()}/`))
      .sort((left, right) => right.id.length - left.id.length)[0];
  }
}

/** 把文件的绝对路径转成相对仓库根目录、用正斜杠的路径（git 用的格式） */
export function toRepoPath(repository: Repository, filePath: string): string {
  return toSlash(path.relative(repository.root, filePath));
}

function toSlash(filePath: string): string {
  return filePath.replace(/\\/g, '/');
}

/** 如果目录在某个 git 仓库里，返回这个仓库 */
async function openRepository(directory: string): Promise<Repository | undefined> {
  const probe = new GitRunner(directory);
  const output = await probe.tryRun(['rev-parse', '--show-toplevel', '--absolute-git-dir']);
  if (!output) return undefined;
  const [topLevel, gitDir] = output.trim().split('\n');
  const root = path.normalize(topLevel);
  return { id: toSlash(root), root, gitDir: path.normalize(gitDir), name: path.basename(root), git: new GitRunner(root) };
}

/** 列出目录下的直接子目录（跳过隐藏目录和 node_modules） */
function listSubdirectories(directory: string): string[] {
  try {
    return fs.readdirSync(directory, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.') && entry.name !== 'node_modules')
      .map(entry => path.join(directory, entry.name));
  } catch {
    return [];
  }
}

/** 读取仓库里登记的子模块路径 */
async function listSubmodulePaths(repository: Repository): Promise<string[]> {
  const output = await repository.git.tryRun(['config', '--file', '.gitmodules', '--get-regexp', '\\.path$']);
  if (!output) return [];
  return output.split('\n').filter(Boolean).map(line => line.slice(line.indexOf(' ') + 1));
}
