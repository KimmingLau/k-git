import * as fs from 'fs/promises';
import * as path from 'path';
import { COMPARE_PREFIX, readDiffSides, toDiffContent } from '../git/diffContent';
import { Repository, toRepoPath } from '../git/RepositoryManager';
import { WebviewMessage } from '../git/types';
import { t } from '../i18n';
import { Controller } from './Controller';

/** 切换到上一个或下一个文件的回调，由打开 diff 的那个界面提供 */
export type FileNavigator = (direction: 'prev' | 'next') => Promise<void>;

/** Diff 界面的控制器 */
export class DiffController extends Controller {
  private current?: { repository: Repository; source: string; path: string; oldPath?: string; navigate: FileNavigator };

  /**
   * 显示一个文件的 diff。
   * source 是提交 hash，或 LOCAL（本地改动，对比最近一次提交）、UNTRACKED（未跟踪的新文件）。
   */
  async show(
    repository: Repository, source: string, filePath: string, navigate: FileNavigator, oldPath?: string,
  ): Promise<void> {
    this.current = { repository, source, path: filePath, oldPath, navigate };
    await this.app.host.revealView('diff', `${path.basename(filePath)} (${describeSource(source)})`);
    await this.refresh();
  }

  async refresh(): Promise<void> {
    if (!this.current || !this.connected) return;
    const { repository, source, path: filePath, oldPath } = this.current;
    const sides = await readDiffSides(repository.git, source, filePath, oldPath);
    const isLocal = source === 'LOCAL' || source === 'UNTRACKED';
    this.send({
      type: 'loadDiff',
      path: filePath,
      oldPath,
      source,
      originalLabel: sides.originalRef ?? '',
      modifiedLabel: sides.modifiedRef ?? t('Working Tree'),
      content: toDiffContent(filePath, sides.original, sides.modified),
      // 只有工作区里还存在的文件可以直接在 diff 里改
      editable: isLocal && sides.modified !== undefined,
      selection: isLocal ? this.app.sidebar.chunkSelectionOf(repository, filePath) : undefined,
    });
  }

  /** 编辑器里保存了文件：如果正好是当前显示的文件，重新读取 diff */
  async onFileSaved(absolutePath: string): Promise<void> {
    if (!this.current) return;
    if (toRepoPath(this.current.repository, absolutePath) === this.current.path) {
      await this.refresh();
    }
  }

  protected async handle(message: WebviewMessage, repository: Repository): Promise<void> {
    switch (message.type) {
      case 'writeFile':
        await writeKeepingLineEndings(path.join(repository.root, message.path), message.content);
        await this.app.refreshAll();
        return;
      case 'setChunkSelection':
        await this.app.sidebar.setChunkSelection(repository, message);
        return;
      case 'openInEditor':
        await this.app.host.openFile(path.join(repository.root, message.path), message.line);
        return;
      case 'openAdjacentFileDiff':
        await this.current?.navigate(message.direction);
        return;
    }
  }
}

/** 把在 diff 里编辑的内容写回文件。界面里统一用 LF，文件原本是 CRLF 的话保持 CRLF */
async function writeKeepingLineEndings(absolutePath: string, content: string): Promise<void> {
  const existing = await fs.readFile(absolutePath, 'utf8').catch(() => '');
  const normalized = content.replace(/\r\n/g, '\n');
  await fs.writeFile(absolutePath, existing.includes('\r\n') ? normalized.replace(/\n/g, '\r\n') : normalized, 'utf8');
}

/** 标题里显示的 diff 来源 */
function describeSource(source: string): string {
  switch (source) {
    case 'LOCAL': return t('Local changes');
    case 'UNTRACKED': return t('New file');
    default: return source.startsWith(COMPARE_PREFIX) ? `${source.slice(COMPARE_PREFIX.length, COMPARE_PREFIX.length + 7)} ↔ ${t('Working Tree')}` : source.slice(0, 7);
  }
}
