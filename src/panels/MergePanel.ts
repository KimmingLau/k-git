import * as vscode from 'vscode';
import * as fs from 'fs/promises';
import * as path from 'path';
import { GitService } from '../git/GitService';
import { getWebviewContent } from '../utils/webviewHelper';
import { WebviewMessage, ExtensionMessage } from '../git/types';

export class MergePanel {
  static currentPanel: MergePanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private readonly gitService: GitService;
  private readonly repoPath: string;
  private onAdjacentFile?: (direction: 'prev' | 'next') => void;
  private onRefresh?: () => void;
  private disposables: vscode.Disposable[] = [];

  private constructor(
    panel: vscode.WebviewPanel,
    gitService: GitService,
    repoPath: string,
    extensionUri: vscode.Uri,
    onAdjacentFile?: (direction: 'prev' | 'next') => void,
    onRefresh?: () => void
  ) {
    this.panel = panel;
    this.gitService = gitService;
    this.repoPath = repoPath;
    this.onAdjacentFile = onAdjacentFile;
    this.onRefresh = onRefresh;

    this.panel.webview.html = getWebviewContent(panel.webview, extensionUri, 'merge');
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
    this.panel.webview.onDidReceiveMessage(
      (msg: WebviewMessage) => this.handleMessage(msg),
      null,
      this.disposables
    );
  }

  static async createOrShow(
    extensionUri: vscode.Uri,
    gitService: GitService,
    repoPath: string,
    filePath?: string,
    onAdjacentFile?: (direction: 'prev' | 'next') => void,
    onRefresh?: () => void
  ) {
    const column = vscode.ViewColumn.Active;

    if (MergePanel.currentPanel) {
      MergePanel.currentPanel.panel.reveal(column);
      if (onAdjacentFile) MergePanel.currentPanel.onAdjacentFile = onAdjacentFile;
      if (onRefresh) MergePanel.currentPanel.onRefresh = onRefresh;
      if (filePath) await MergePanel.currentPanel.loadConflict(filePath);
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'gitPlusMerge',
      'Merge Editor',
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [extensionUri],
      }
    );

    MergePanel.currentPanel = new MergePanel(panel, gitService, repoPath, extensionUri, onAdjacentFile, onRefresh);

    // Auto-load first conflicted file or the specified one
    const targetFile = filePath ?? (await gitService.getConflictedFiles())[0];
    if (targetFile) {
      await MergePanel.currentPanel.loadConflict(targetFile);
    }
  }

  static close() {
    if (MergePanel.currentPanel) {
      MergePanel.currentPanel.panel.dispose();
    }
  }

  private async loadConflict(filePath: string) {
    try {
      this.panel.title = `Merge: ${path.basename(filePath)}`;
      const conflict = await this.gitService.getMergeConflict(filePath);
      await this.sendMessage({ type: 'loadMergeConflict', conflict });
    } catch (err) {
      vscode.window.showErrorMessage(`Git Plus: ${err}`);
    }
  }

  private async handleMessage(msg: WebviewMessage) {
    try {
      switch (msg.type) {
        case 'saveMergeResult': {
          const fullPath = path.join(this.repoPath, msg.path);
          await fs.writeFile(fullPath, msg.content, 'utf-8');
          await this.sendMessage({ type: 'operationResult', success: true, message: 'Saved' });
          break;
        }
        case 'markResolved': {
          await this.gitService.markResolved(msg.path);
          this.onRefresh?.();
          await this.sendMessage({ type: 'operationResult', success: true, message: `Marked ${msg.path} as resolved` });
          // Load next conflicted file
          const remaining = await this.gitService.getConflictedFiles();
          if (remaining.length > 0) {
            await this.loadConflict(remaining[0]);
          } else {
            await this.sendMessage({ type: 'operationResult', success: true, message: 'All conflicts resolved!' });
          }
          break;
        }
        case 'applyAndContinue': {
          const fullPath2 = path.join(this.repoPath, msg.path);
          await fs.writeFile(fullPath2, msg.content, 'utf-8');
          await this.gitService.markResolved(msg.path);
          this.onRefresh?.();
          const remaining2 = await this.gitService.getConflictedFiles();
          if (remaining2.length > 0) {
            if (this.onAdjacentFile) {
              this.onAdjacentFile('next');
            } else {
              await this.loadConflict(remaining2[0]);
            }
          } else {
            this.panel.dispose();
          }
          break;
        }
        case 'openAdjacentFileMerge': {
          this.onAdjacentFile?.(msg.direction);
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
    MergePanel.currentPanel = undefined;
    this.panel.dispose();
    this.disposables.forEach(d => d.dispose());
    this.disposables = [];
  }
}
