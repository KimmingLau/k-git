import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { GitService } from '../git/GitService';
import { WebviewMessage, ExtensionMessage } from '../git/types';
import { DiffContentProvider } from './DiffContentProvider';

/**
 * Git Log 底部面板（与 Terminal/Output 同区域）
 */
export class LogPanelProvider implements vscode.WebviewViewProvider {
  public static readonly viewId = 'git-plus.logView';

  private view?: vscode.WebviewView;
  private pendingBranch?: string;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly gitService: GitService,
  ) {}

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ) {
    this.view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [this.extensionUri],
    };

    webviewView.webview.html = this.getHtml(webviewView.webview);

    webviewView.webview.onDidReceiveMessage(
      (msg: WebviewMessage) => this.handleMessage(msg)
    );

    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        this.loadData(this.pendingBranch);
      }
    });

    this.loadData(this.pendingBranch);
  }

  /** 从外部触发：聚焦面板并加载指定分支的提交 */
  public async focusAndLoad(branch?: string) {
    this.pendingBranch = branch;
    // 先让面板可见
    await vscode.commands.executeCommand(`${LogPanelProvider.viewId}.focus`);
    // 若 view 已经可见，resolveWebviewView 不会再调，手动发送数据
    if (this.view?.visible) {
      await this.loadData(branch);
    }
  }

  private async loadData(branch?: string) {
    this.send({ type: 'setLoading', loading: true });
    if (branch !== undefined) {
      this.send({ type: 'setActiveBranch', branch });
    }
    try {
      const commits = await this.gitService.getLog({ branch });
      this.send({ type: 'loadCommits', commits, totalCount: commits.length });
    } catch (err) {
      vscode.window.showErrorMessage(`K-Git: ${err}`);
    } finally {
      this.send({ type: 'setLoading', loading: false });
    }
  }

  private async handleMessage(msg: WebviewMessage) {
    try {
      switch (msg.type) {
        case 'getCommits': {
          this.pendingBranch = msg.branch;
          await this.loadData(msg.branch);
          break;
        }
        case 'getCommitDetail': {
          const detail = await this.gitService.getCommitDetail(msg.hash);
          this.send({ type: 'loadCommitDetail', detail });
          break;
        }
        case 'getFileDiff': {
          await this.openDiffInEditor(msg.hash, msg.path);
          break;
        }
        case 'checkout': {
          await this.gitService.checkout(msg.ref);
          this.send({ type: 'operationResult', success: true, message: `Checked out ${msg.ref}` });
          await this.loadData(this.pendingBranch);
          break;
        }
        case 'cherryPick': {
          await this.gitService.cherryPick(msg.hash);
          this.send({ type: 'operationResult', success: true, message: `Cherry-picked ${msg.hash.slice(0, 7)}` });
          await this.loadData(this.pendingBranch);
          break;
        }
        case 'revert': {
          await this.gitService.revert(msg.hash);
          this.send({ type: 'operationResult', success: true, message: `Reverted ${msg.hash.slice(0, 7)}` });
          await this.loadData(this.pendingBranch);
          break;
        }
        case 'createBranch': {
          await this.gitService.createBranch(msg.name, msg.from);
          this.send({ type: 'operationResult', success: true, message: `Created branch ${msg.name}` });
          await this.loadData(this.pendingBranch);
          break;
        }
      }
    } catch (err) {
      this.send({ type: 'operationResult', success: false, message: String(err) });
      vscode.window.showErrorMessage(`K-Git: ${err}`);
    }
  }

  private async openDiffInEditor(hash: string, filePath: string) {
    const name = path.basename(filePath);
    await vscode.commands.executeCommand(
      'vscode.diff',
      DiffContentProvider.uri(filePath, `${hash}^`),
      DiffContentProvider.uri(filePath, hash),
      `${name} @ ${hash.slice(0, 7)}`
    );
  }

  private send(msg: ExtensionMessage) {
    this.view?.webview.postMessage(msg);
  }

  private getHtml(webview: vscode.Webview): string {
    const distRoot = vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview');
    const htmlPath = path.join(distRoot.fsPath, 'src', 'main', 'index.html');

    if (!fs.existsSync(htmlPath)) {
      return `<!DOCTYPE html><html><body style="color:var(--vscode-foreground);padding:16px;font-size:12px">
        <p>Run <code>npm run build:webview</code> to build the UI.</p>
      </body></html>`;
    }

    let html = fs.readFileSync(htmlPath, 'utf-8');
    const assetsBase = webview.asWebviewUri(vscode.Uri.joinPath(distRoot, 'assets')).toString().replace(/\/assets$/, '');
    html = html.replace(/\/(assets\/[^"']+)/g, `${assetsBase}/$1`);

    const nonce = getNonce();
    html = html.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}' ${webview.cspSource}; img-src ${webview.cspSource} data:;">`);
    html = html.replace(/<script type="module"/g, `<script nonce="${nonce}" type="module"`);
    html = html.replace(/<script crossorigin/g, `<script nonce="${nonce}" crossorigin`);

    return html;
  }
}

function getNonce() {
  let text = '';
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) text += chars[Math.floor(Math.random() * chars.length)];
  return text;
}
