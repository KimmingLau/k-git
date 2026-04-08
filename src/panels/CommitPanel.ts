import * as vscode from 'vscode';
import { GitService } from '../git/GitService';
import { getWebviewContent } from '../utils/webviewHelper';
import { WebviewMessage, ExtensionMessage } from '../git/types';

export class CommitPanel {
  static currentPanel: CommitPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private readonly gitService: GitService;
  private disposables: vscode.Disposable[] = [];

  private extensionUri: vscode.Uri;

  private constructor(panel: vscode.WebviewPanel, gitService: GitService, extensionUri: vscode.Uri) {
    this.panel = panel;
    this.gitService = gitService;
    this.extensionUri = extensionUri;

    this.panel.webview.html = getWebviewContent(panel.webview, extensionUri, 'commit');
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
    this.panel.webview.onDidReceiveMessage(
      (msg: WebviewMessage) => this.handleMessage(msg),
      null,
      this.disposables
    );
  }

  static createOrShow(extensionUri: vscode.Uri, gitService: GitService) {
    const column = vscode.ViewColumn.Beside;

    if (CommitPanel.currentPanel) {
      CommitPanel.currentPanel.panel.reveal(column);
      CommitPanel.currentPanel.refresh();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'gitPlusCommit',
      'Git Commit',
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [extensionUri],
      }
    );

    CommitPanel.currentPanel = new CommitPanel(panel, gitService, extensionUri);
    CommitPanel.currentPanel.refresh();
  }

  private async refresh() {
    try {
      const files = await this.gitService.getStatus();
      await this.sendMessage({ type: 'loadStatus', files });
    } catch (err) {
      vscode.window.showErrorMessage(`Git Plus: ${err}`);
    }
  }

  private async handleMessage(msg: WebviewMessage) {
    try {
      switch (msg.type) {
        case 'getStatus': {
          await this.refresh();
          break;
        }
        case 'getFileDiff': {
          // For uncommitted changes, use index vs working tree diff
          const diff = await this.gitService.getFileDiff(msg.hash || 'HEAD', msg.path);
          await this.sendMessage({ type: 'loadFileDiff', path: msg.path, diff });
          break;
        }
        case 'stageFile': {
          await this.gitService.stageFile(msg.path);
          await this.refresh();
          break;
        }
        case 'unstageFile': {
          await this.gitService.unstageFile(msg.path);
          await this.refresh();
          break;
        }
        case 'stageAll': {
          await this.gitService.stageAll();
          await this.refresh();
          break;
        }
        case 'unstageAll': {
          await this.gitService.unstageAll();
          await this.refresh();
          break;
        }
        case 'openMergeForFile': {
          const repoPath = vscode.workspace.workspaceFolders?.[0].uri.fsPath ?? '';
          const { MergePanel } = await import('./MergePanel');
          await MergePanel.createOrShow(this.extensionUri, this.gitService, repoPath, msg.path);
          break;
        }
        case 'commit': {
          await this.gitService.commit(msg.message, msg.amend, msg.signoff);
          await this.sendMessage({
            type: 'operationResult',
            success: true,
            message: msg.amend ? 'Commit amended' : 'Committed successfully',
          });
          await this.refresh();
          break;
        }
      }
    } catch (err) {
      await this.sendMessage({ type: 'operationResult', success: false, message: String(err) });
      vscode.window.showErrorMessage(`Git Plus: ${err}`);
    }
  }

  private sendMessage(msg: ExtensionMessage): Thenable<boolean> {
    return this.panel.webview.postMessage(msg);
  }

  private dispose() {
    CommitPanel.currentPanel = undefined;
    this.panel.dispose();
    this.disposables.forEach(d => d.dispose());
    this.disposables = [];
  }
}
