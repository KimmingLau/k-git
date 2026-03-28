import * as vscode from 'vscode';
import { GitService } from './git/GitService';
import { MergePanel } from './panels/MergePanel';
import { SidebarProvider } from './providers/SidebarProvider';
import { LogPanelProvider } from './providers/LogPanelProvider';
import { DiffContentProvider } from './providers/DiffContentProvider';

let gitService: GitService | null = null;
let sidebarProvider: SidebarProvider | null = null;
let logPanelProvider: LogPanelProvider | null = null;

export async function activate(context: vscode.ExtensionContext) {
  console.log('K-Git: activating...');

  gitService = await GitService.fromWorkspace();
  if (!gitService) {
    vscode.window.showWarningMessage('K-Git: No git repository found in workspace.');
    return;
  }

  // ── DiffContentProvider ──────────────────────────────────────────────────
  const diffProvider = new DiffContentProvider(gitService);
  context.subscriptions.push(
    vscode.workspace.registerTextDocumentContentProvider(DiffContentProvider.scheme, diffProvider)
  );

  // ── Primary Sidebar WebviewView ──────────────────────────────────────────
  sidebarProvider = new SidebarProvider(context.extensionUri, gitService);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      SidebarProvider.viewId,
      sidebarProvider,
      { webviewOptions: { retainContextWhenHidden: true } }
    )
  );

  // ── Git Log 底部面板 ─────────────────────────────────────────────────────
  logPanelProvider = new LogPanelProvider(context.extensionUri, gitService);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      LogPanelProvider.viewId,
      logPanelProvider,
      { webviewOptions: { retainContextWhenHidden: true } }
    )
  );

  // 监听 git 文件变化 → 刷新侧边栏
  const watcher = vscode.workspace.createFileSystemWatcher('**/.git/{HEAD,refs/**,index}');
  watcher.onDidChange(() => sidebarProvider?.refresh());
  watcher.onDidCreate(() => sidebarProvider?.refresh());
  context.subscriptions.push(watcher);

  // ── Commands ─────────────────────────────────────────────────────────────

  // Git Log：聚焦底部面板，可传分支
  context.subscriptions.push(
    vscode.commands.registerCommand('git-plus.showLog', (branch?: string) => {
      if (!logPanelProvider) return;
      logPanelProvider.focusAndLoad(branch);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('git-plus.openCommit', () => {
      // 聚焦侧边栏
      vscode.commands.executeCommand(`${SidebarProvider.viewId}.focus`);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('git-plus.openMerge', async (filePath?: string) => {
      if (!gitService) return;
      const repoPath = vscode.workspace.workspaceFolders?.[0].uri.fsPath ?? '';
      await MergePanel.createOrShow(context.extensionUri, gitService, repoPath, filePath);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('git-plus.refreshBranches', () => {
      sidebarProvider?.refresh();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('git-plus.fetchAll', async () => {
      if (!gitService) return;
      try {
        await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'K-Git: Fetching…' },
          () => gitService!.fetch(undefined, true)
        );
        sidebarProvider?.refresh();
        vscode.window.showInformationMessage('K-Git: Fetch 完成');
      } catch (err) {
        vscode.window.showErrorMessage(`K-Git: ${err}`);
      }
    })
  );

  // 冲突文件检测
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(async doc => {
      if (!gitService || doc.uri.scheme !== 'file') return;
      if (doc.getText().includes('<<<<<<< ')) {
        const action = await vscode.window.showInformationMessage(
          `K-Git: 检测到冲突 ${doc.fileName.split('/').pop()}`,
          'Open Merge Editor'
        );
        if (action === 'Open Merge Editor') {
          const repoPath = vscode.workspace.workspaceFolders?.[0].uri.fsPath ?? '';
          const relPath = doc.uri.fsPath.replace(repoPath + '/', '');
          vscode.commands.executeCommand('git-plus.openMerge', relPath);
        }
      }
    })
  );

  console.log('K-Git: activated');
}

export function deactivate() {
  gitService = null;
  sidebarProvider = null;
  logPanelProvider = null;
}
