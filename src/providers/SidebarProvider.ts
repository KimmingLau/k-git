import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { GitService } from '../git/GitService';
import { WebviewMessage, ExtensionMessage } from '../git/types';
import { DiffContentProvider } from './DiffContentProvider';
import { DiffPanel } from '../panels/DiffPanel';
import { MergePanel } from '../panels/MergePanel';

export class SidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewId = 'git-plus.sidebarView';
  private view?: vscode.WebviewView;
  private readonly gitService: GitService;
  private readonly extensionUri: vscode.Uri;
  private diffPanel?: DiffPanel;

  // 缓存当前文件列表和统一导航状态
  private cachedFiles: import('../git/types').StatusFile[] = [];
  private currentFilePath: string = '';

  constructor(extensionUri: vscode.Uri, gitService: GitService) {
    this.extensionUri = extensionUri;
    this.gitService = gitService;
  }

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

    // 可见时刷新数据
    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) this.refresh();
    });

    this.refresh();
  }

  /** 供外部调用刷新（如 git 文件变化） */
  public refresh() {
    if (!this.view?.visible) return;
    this.refreshData();
  }

  private async refreshData() {
    try {
      const [files, branches] = await Promise.all([
        this.gitService.getStatus(),
        this.gitService.getBranches(),
      ]);
      this.cachedFiles = files;
      this.send({ type: 'loadStatus', files });
      this.send({ type: 'loadBranches', branches });
    } catch (err) {
      console.error('K-Git sidebar refresh error:', err);
    }
  }

  private async handleMessage(msg: WebviewMessage) {
    try {
      switch (msg.type) {
        // ── Commit 操作 ─────────────────────────────────────
        case 'getStatus': {
          const files = await this.gitService.getStatus();
          this.send({ type: 'loadStatus', files });
          break;
        }
        case 'getFileDiff': {
          // 在编辑区打开 diff（VSCode 原生 diff 编辑器）
          await this.openDiffInEditor(msg.hash, msg.path);
          break;
        }
        case 'stageFile': {
          await this.gitService.stageFile(msg.path);
          await this.refreshData();
          break;
        }
        case 'unstageFile': {
          await this.gitService.unstageFile(msg.path, msg.isNew);
          await this.refreshData();
          break;
        }
        case 'intentToAdd': {
          await this.gitService.intentToAdd(msg.path);
          await this.refreshData();
          break;
        }
        case 'deleteFile': {
          await this.gitService.deleteFile(msg.path);
          await this.refreshData();
          break;
        }
        case 'rollbackFile': {
          await this.gitService.rollbackFile(msg.path, msg.staged);
          await this.refreshData();
          break;
        }
        case 'stageAll':    await this.gitService.stageAll();            await this.refreshData(); break;
        case 'unstageAll':  await this.gitService.unstageAll();          await this.refreshData(); break;
        case 'commit': {
          await this.gitService.commit(msg.message, msg.amend, msg.signoff);
          vscode.window.showInformationMessage(`K-Git: ${msg.amend ? '已修改提交' : '提交成功！'}`);
          await this.refreshData();
          break;
        }
        case 'commitAndPush': {
          await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'K-Git: Committing & Pushing…' },
            async () => {
              const { branch, setUpstream } = await this.gitService.commitAndPush(
                msg.message, 'origin', msg.amend, msg.signoff,
              );
              const note = setUpstream ? `（已设置 upstream: origin/${branch}）` : '';
              vscode.window.showInformationMessage(`K-Git: 提交并推送成功${note}`);
            }
          );
          await this.refreshData();
          break;
        }
        case 'getLastCommitMessage': {
          const message = await this.gitService.getLastCommitMessage();
          this.send({ type: 'loadLastCommitMessage', message });
          break;
        }

        // ── 分支操作 ─────────────────────────────────────────
        case 'getBranches': {
          const branches = await this.gitService.getBranches();
          this.send({ type: 'loadBranches', branches });
          break;
        }
        case 'checkout': {
          await this.gitService.checkout(msg.ref);
          vscode.window.showInformationMessage(`K-Git: 已切换到 ${msg.ref}`);
          await this.refreshData();
          break;
        }
        case 'createBranch': {
          await this.gitService.createBranch(msg.name, msg.from);
          vscode.window.showInformationMessage(`K-Git: 已创建分支 ${msg.name}`);
          await this.refreshData();
          break;
        }
        case 'showCreateBranchInputFrom': {
          const name = await vscode.window.showInputBox({
            title: `新建分支（基于 ${msg.from}）`,
            prompt: '输入新分支名称',
            placeHolder: 'branch-name',
          });
          if (!name?.trim()) break;
          await this.gitService.createBranch(name.trim(), msg.from);
          vscode.window.showInformationMessage(`K-Git: 已创建并切换到分支 ${name.trim()}`);
          await this.refreshData();
          break;
        }
        case 'deleteBranch': {
          await this.gitService.deleteBranch(msg.name, msg.force);
          vscode.window.showInformationMessage(`K-Git: 已删除 ${msg.name}`);
          await this.refreshData();
          break;
        }
        case 'merge': {
          await this.gitService.merge(msg.branch);
          vscode.window.showInformationMessage(`K-Git: 已合并 ${msg.branch}`);
          await this.refreshData();
          break;
        }
        case 'rebase': {
          await this.gitService.rebase(msg.branch);
          vscode.window.showInformationMessage(`K-Git: 已 rebase 到 ${msg.branch}`);
          await this.refreshData();
          break;
        }
        case 'push': {
          await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'K-Git: Pushing…' },
            () => this.gitService.push('origin', msg.branch)
          );
          vscode.window.showInformationMessage(`K-Git: Push 成功`);
          await this.refreshData();
          break;
        }
        case 'pull': {
          await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'K-Git: Pulling…' },
            () => this.gitService.pull('origin', msg.branch)
          );
          vscode.window.showInformationMessage(`K-Git: Pull 成功`);
          await this.refreshData();
          break;
        }
        case 'fetch': {
          await this.gitService.fetch(undefined, true);
          vscode.window.showInformationMessage(`K-Git: Fetch 成功`);
          await this.refreshData();
          break;
        }

        case 'openMergeForFile': {
          const repoPath = vscode.workspace.workspaceFolders?.[0].uri.fsPath ?? '';
          this.currentFilePath = msg.path;
          await MergePanel.createOrShow(
            this.extensionUri, this.gitService, repoPath, msg.path,
            (dir) => this.navigateUnifiedFile(dir),
            () => this.refreshData()
          );
          break;
        }

        // ── Log 面板 ─────────────────────────────────────────
        case 'getCommits': {
          // 打开主 Log 面板，显示指定分支
          vscode.commands.executeCommand('git-plus.showLog', msg.branch);
          break;
        }
      }
    } catch (err) {
      this.send({ type: 'operationResult', success: false, message: String(err) });
      vscode.window.showErrorMessage(`K-Git: ${err}`);
    }
  }

  /** Open diff in custom DiffPanel */
  private async openDiffInEditor(hash: string, filePath: string) {
    this.currentFilePath = filePath;
    if (!this.diffPanel || this.diffPanel !== DiffPanel.currentPanel) {
      this.diffPanel = DiffPanel.createOrShow(
        this.extensionUri,
        this.gitService,
        (diffPath, selected, total) => {
          this.send({
            type: 'fileHunkSelection',
            path: diffPath,
            selectedCount: selected,
            totalCount: total,
          });
        },
        () => this.refreshData(),
        (direction) => this.navigateUnifiedFile(direction)
      );
    }
    const isStaged = hash === 'STAGED';
    await this.diffPanel.loadDiff(hash, filePath, isStaged);
  }

  /** 构建统一文件列表：conflicts → staged → unstaged → unversioned */
  private buildUnifiedFileList(): { path: string; kind: 'conflict' | 'diff'; hash: string }[] {
    const conflicts   = this.cachedFiles.filter(f => f.conflict);
    const staged      = this.cachedFiles.filter(f => f.staged);
    const unstaged    = this.cachedFiles.filter(f => !f.staged && !f.conflict && f.index !== '?' && f.working !== '?');
    const unversioned = this.cachedFiles.filter(f => f.index === '?' || f.working === '?');

    const diffHash = (f: import('../git/types').StatusFile) => {
      const isIntentToAdd = f.index === ' ' && f.working === 'A';
      if (f.index === '?' || f.working === '?' || isIntentToAdd) return 'UNTRACKED';
      return f.staged ? 'STAGED' : 'UNSTAGED';
    };

    return [
      ...conflicts.map(f => ({ path: f.path, kind: 'conflict' as const, hash: '' })),
      ...staged.map(f => ({ path: f.path, kind: 'diff' as const, hash: diffHash(f) })),
      ...unstaged.map(f => ({ path: f.path, kind: 'diff' as const, hash: diffHash(f) })),
      ...unversioned.map(f => ({ path: f.path, kind: 'diff' as const, hash: diffHash(f) })),
    ];
  }

  /** 统一导航：跨 conflicts / changes / unversioned 文件 */
  private async navigateUnifiedFile(direction: 'prev' | 'next') {
    const list = this.buildUnifiedFileList();
    if (list.length === 0) return;
    const idx = list.findIndex(f => f.path === this.currentFilePath);
    let nextIdx: number;
    if (direction === 'next') {
      nextIdx = idx < 0 ? 0 : Math.min(idx + 1, list.length - 1);
    } else {
      nextIdx = idx < 0 ? list.length - 1 : Math.max(idx - 1, 0);
    }
    if (nextIdx === idx) return; // 已在边界

    const next = list[nextIdx];
    this.currentFilePath = next.path;

    if (next.kind === 'conflict') {
      DiffPanel.close();
      const repoPath = vscode.workspace.workspaceFolders?.[0].uri.fsPath ?? '';
      await MergePanel.createOrShow(
        this.extensionUri, this.gitService, repoPath, next.path,
        (dir) => this.navigateUnifiedFile(dir),
        () => this.refreshData()
      );
    } else {
      MergePanel.close();
      await this.openDiffInEditor(next.hash, next.path);
    }
  }

  /** 构造 git scheme URI，交给 VSCode 内置 git 扩展解析 */
  private gitUri(filePath: string, ref: string): vscode.Uri {
    return vscode.Uri.from({
      scheme: 'git',
      path: path.join(vscode.workspace.workspaceFolders?.[0].uri.fsPath ?? '', filePath),
      query: JSON.stringify({ path: filePath, ref }),
    });
  }

  private send(msg: ExtensionMessage) {
    this.view?.webview.postMessage(msg);
  }

  private getHtml(webview: vscode.Webview): string {
    const distRoot = vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview');
    const htmlPath = path.join(distRoot.fsPath, 'src', 'sidebar', 'index.html');

    if (!fs.existsSync(htmlPath)) {
      return this.fallbackHtml();
    }

    let html = fs.readFileSync(htmlPath, 'utf-8');

    // 将 /assets/... 替换为 webview URI
    const assetsBase = webview.asWebviewUri(vscode.Uri.joinPath(distRoot, 'assets')).toString().replace(/\/assets$/, '');
    html = html.replace(/\/(assets\/[^"']+)/g, `${assetsBase}/$1`);

    const nonce = getNonce();
    html = html.replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}' ${webview.cspSource}; img-src ${webview.cspSource} data:;">`);
    html = html.replace(/<script type="module"/g, `<script nonce="${nonce}" type="module"`);
    html = html.replace(/<script crossorigin/g, `<script nonce="${nonce}" crossorigin`);

    return html;
  }

  private fallbackHtml(): string {
    return `<!DOCTYPE html><html><body style="color:var(--vscode-foreground);font-family:var(--vscode-font-family);padding:16px;font-size:12px">
      <p>Run <code>npm run build:webview</code> to build the sidebar UI.</p>
    </body></html>`;
  }
}

function getNonce() {
  let text = '';
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) text += chars[Math.floor(Math.random() * chars.length)];
  return text;
}
