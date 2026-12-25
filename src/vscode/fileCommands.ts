import * as vscode from 'vscode';
import { App } from '../controllers/App';
import { RepositoryManager } from '../git/RepositoryManager';
import { t } from '../i18n';
import { Annotator, FileTarget } from './annotate';

/** 这些命令打开的 diff 只有一个文件，没有"上一个 / 下一个文件"可切换 */
const noNavigation = async () => undefined;

/**
 * 登记作用在单个文件上的命令：标注、看历史、比较、回滚。
 * 它们出现在编辑器、标签页和资源管理器的右键菜单里。
 */
export function registerFileCommands(app: App, repos: RepositoryManager, annotator: Annotator): vscode.Disposable[] {
  /** 登记一个命令；出错时弹提示，而不是悄悄失败 */
  const register = (name: string, handler: (...args: never[]) => unknown) =>
    vscode.commands.registerCommand(name, async (...args: never[]) => {
      try {
        await handler(...args);
      } catch (error) {
        app.host.error(error instanceof Error ? error.message : String(error));
      }
    });

  /** 命令作用在哪个文件上：菜单传来的文件优先，否则是当前编辑器里的文件 */
  const targetOf = async (uri?: vscode.Uri): Promise<FileTarget> => {
    const resolved = uri ?? vscode.window.activeTextEditor?.document.uri;
    const target = resolved && annotator.resolve(resolved);
    if (!target) throw new Error(t('This file is not in a git repository'));
    await activate(target.repository.id);
    return target;
  };

  /** 文件在另一个仓库里时，先把界面切到那个仓库 */
  const activate = async (repositoryId: string) => {
    if (repos.active?.id === repositoryId) return;
    repos.setActive(repositoryId);
    await app.refreshAll();
  };

  return [
    register('git-plus.annotate', async (uri?: vscode.Uri) => {
      const active = vscode.window.activeTextEditor;
      // 从资源管理器点的文件可能还没打开，先打开它
      const editor = uri && uri.toString() !== active?.document.uri.toString()
        ? await vscode.window.showTextDocument(uri)
        : active;
      if (editor) await annotator.toggle(editor);
    }),
    register('git-plus.fileHistory', async (uri?: vscode.Uri) => app.log.showFileHistory((await targetOf(uri)).path)),
    register('git-plus.selectionHistory', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) return;
      const { start, end } = editor.selection;
      // 选区结束在某一行的开头时，那一行其实没被选中
      const lastLine = end.character === 0 && end.line > start.line ? end.line : end.line + 1;
      await app.log.showFileHistory((await targetOf(editor.document.uri)).path, { start: start.line + 1, end: lastLine });
    }),
    register('git-plus.compareWithHead', async (uri?: vscode.Uri) => {
      const target = await targetOf(uri);
      await app.diff.show(target.repository, 'LOCAL', target.path, noNavigation);
    }),
    register('git-plus.compareWithBranch', async (uri?: vscode.Uri) => {
      const target = await targetOf(uri);
      await app.refs.compareFile(target.repository, target.path);
    }),
    register('git-plus.rollbackFile', async (uri?: vscode.Uri) => {
      const target = await targetOf(uri);
      await app.sidebar.receive({ type: 'rollbackChanges', paths: [target.path] });
    }),

    // ── 标注的悬停提示里的链接 ──
    register('git-plus.showCommitInLog', async (repositoryId: string, hash: string) => {
      await activate(repositoryId);
      await app.log.showSearch(hash);
    }),
    register('git-plus.showCommitFileDiff', async (repositoryId: string, hash: string, filePath: string) => {
      const repository = repos.get(repositoryId);
      if (repository) await app.diff.show(repository, hash, filePath, noNavigation);
    }),
    register('git-plus.annotateRevision', async (repositoryId: string, hash: string, filePath: string) => {
      const repository = repos.get(repositoryId);
      if (repository) await annotator.openRevision(repository, filePath, hash);
    }),
  ];
}
