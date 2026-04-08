import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { GitService } from '../git/GitService';
import { WebviewMessage, ExtensionMessage } from '../git/types';

function getNonce() {
  let text = '';
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) text += chars[Math.floor(Math.random() * chars.length)];
  return text;
}

export class DiffPanel {
  static currentPanel: DiffPanel | undefined;

  private readonly panel: vscode.WebviewPanel;
  private readonly extensionUri: vscode.Uri;
  private readonly gitService: GitService;
  private disposables: vscode.Disposable[] = [];

  private currentPath: string = '';
  private currentHash: string = '';
  private currentIsStaged: boolean = false;
  private disposed: boolean = false;

  private onHunkSelectionChange?: (path: string, selected: number, total: number) => void;
  private onRevertCallback?: () => void;
  private onAdjacentFile?: (direction: 'prev' | 'next') => void;

  private constructor(
    panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    gitService: GitService,
    onHunkChange?: (path: string, selected: number, total: number) => void,
    onRevert?: () => void,
    onAdjacentFile?: (direction: 'prev' | 'next') => void
  ) {
    this.panel = panel;
    this.extensionUri = extensionUri;
    this.gitService = gitService;
    this.onHunkSelectionChange = onHunkChange;
    this.onRevertCallback = onRevert;
    this.onAdjacentFile = onAdjacentFile;

    this.panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [extensionUri],
    };

    this.panel.webview.html = this.getHtml(this.panel.webview);

    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);

    // 切回 diff 面板时刷新
    this.panel.onDidChangeViewState(
      e => { if (e.webviewPanel.active) this.reloadCurrent(); },
      null,
      this.disposables
    );

    // 文件保存时刷新（仅当前显示的文件）
    vscode.workspace.onDidSaveTextDocument(
      doc => {
        if (this.currentPath && doc.uri.fsPath.endsWith(this.currentPath)) {
          this.reloadCurrent();
        }
      },
      null,
      this.disposables
    );

    this.panel.webview.onDidReceiveMessage(
      (msg: WebviewMessage) => this.handleMessage(msg),
      null,
      this.disposables
    );
  }

  static createOrShow(
    extensionUri: vscode.Uri,
    gitService: GitService,
    onHunkChange?: (path: string, selected: number, total: number) => void,
    onRevert?: () => void,
    onAdjacentFile?: (direction: 'prev' | 'next') => void
  ): DiffPanel {
    if (DiffPanel.currentPanel && !DiffPanel.currentPanel.disposed) {
      DiffPanel.currentPanel.panel.reveal(vscode.ViewColumn.One);
      DiffPanel.currentPanel.onHunkSelectionChange = onHunkChange;
      DiffPanel.currentPanel.onRevertCallback = onRevert;
      DiffPanel.currentPanel.onAdjacentFile = onAdjacentFile;
      return DiffPanel.currentPanel;
    }

    const panel = vscode.window.createWebviewPanel(
      'gitPlusDiff',
      'K-Git: Diff',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [extensionUri],
      }
    );

    DiffPanel.currentPanel = new DiffPanel(panel, extensionUri, gitService, onHunkChange, onRevert, onAdjacentFile);
    return DiffPanel.currentPanel;
  }

  static close() {
    if (DiffPanel.currentPanel && !DiffPanel.currentPanel.disposed) {
      DiffPanel.currentPanel.panel.dispose();
    }
  }

  async loadDiff(hash: string, filePath: string, isStaged: boolean): Promise<void> {
    this.currentPath = filePath;
    this.currentHash = hash;
    this.currentIsStaged = isStaged;

    const fileName = path.basename(filePath);
    const label = isStaged ? 'Staged' : hash === 'UNSTAGED' ? 'Unstaged' : hash.slice(0, 7);
    this.panel.title = `${fileName} (${label})`;
    this.panel.reveal(vscode.ViewColumn.One);

    try {
      const raw = await this.gitService.getFileDiff(hash, filePath);
      await this.send({
        type: 'loadDiff',
        path: filePath,
        hash,
        raw,
        isStaged,
      });
    } catch (err) {
      vscode.window.showErrorMessage(`K-Git Diff: ${err}`);
    }
  }

  setAllHunksSelected(checked: boolean): void {
    this.send({ type: 'setAllHunksSelected', checked });
  }

  private reloadCurrent(): void {
    if (this.currentPath && this.currentHash) {
      this.loadDiff(this.currentHash, this.currentPath, this.currentIsStaged);
    }
  }

  private async handleMessage(msg: WebviewMessage): Promise<void> {
    try {
      switch (msg.type) {
        case 'hunkSelectionChange': {
          this.onHunkSelectionChange?.(msg.path, msg.selectedCount, msg.totalCount);
          break;
        }
        case 'navigateToChange': {
          const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
          const fileUri = vscode.Uri.file(path.join(workspaceRoot, msg.path));
          const pos = new vscode.Position(Math.max(0, msg.line - 1), 0);
          await vscode.window.showTextDocument(fileUri, {
            selection: new vscode.Range(pos, pos),
            preserveFocus: false,
          });
          break;
        }
        case 'openInEditor': {
          const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
          const fileUri = vscode.Uri.file(path.join(workspaceRoot, msg.path));
          await vscode.window.showTextDocument(fileUri, { preserveFocus: false });
          break;
        }
        case 'openAdjacentFileDiff': {
          this.onAdjacentFile?.(msg.direction);
          break;
        }
        case 'revertHunk': {
          if (msg.isStaged) {
            await this.gitService.revertHunkStaged(msg.path, msg.hunkPatch);
          } else {
            await this.gitService.revertHunkUnstaged(msg.path, msg.hunkPatch);
          }
          // 通知侧边栏刷新状态
          this.onRevertCallback?.();
          // Reload diff after revert
          await this.loadDiff(this.currentHash, this.currentPath, this.currentIsStaged);
          break;
        }
      }
    } catch (err) {
      vscode.window.showErrorMessage(`K-Git Diff: ${err}`);
    }
  }

  private send(msg: ExtensionMessage): Thenable<boolean> {
    return this.panel.webview.postMessage(msg);
  }

  private getHtml(webview: vscode.Webview): string {
    const distRoot = vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview');
    const htmlPath = path.join(distRoot.fsPath, 'src', 'diff', 'index.html');

    if (!fs.existsSync(htmlPath)) {
      return this.fallbackHtml();
    }

    let html = fs.readFileSync(htmlPath, 'utf-8');

    // Replace /assets/... with webview URIs
    const assetsBase = webview.asWebviewUri(
      vscode.Uri.joinPath(distRoot, 'assets')
    ).toString().replace(/\/assets$/, '');
    html = html.replace(/\/(assets\/[^"']+)/g, `${assetsBase}/$1`);

    const nonce = getNonce();
    html = html.replace(
      '<head>',
      `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}' ${webview.cspSource}; img-src ${webview.cspSource} data:;">`
    );
    html = html.replace(/<script type="module"/g, `<script nonce="${nonce}" type="module"`);
    html = html.replace(/<script crossorigin/g, `<script nonce="${nonce}" crossorigin`);

    return html;
  }

  private fallbackHtml(): string {
    return `<!DOCTYPE html><html><body style="color:var(--vscode-foreground);font-family:var(--vscode-font-family);padding:16px;font-size:12px">
      <p>Run <code>npm run build:webview</code> to build the diff UI.</p>
    </body></html>`;
  }

  private dispose() {
    this.disposed = true;
    DiffPanel.currentPanel = undefined;
    this.panel.dispose();
    this.disposables.forEach(d => d.dispose());
    this.disposables = [];
  }
}
