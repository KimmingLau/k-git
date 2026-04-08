import * as vscode from 'vscode';
import { GitService } from '../git/GitService';
import { getWebviewContent } from '../utils/webviewHelper';
import { WebviewMessage, ExtensionMessage } from '../git/types';

export class GitLogPanel {
  static currentPanel: GitLogPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private readonly gitService: GitService;
  private disposables: vscode.Disposable[] = [];

  private extensionUri: vscode.Uri;

  private constructor(panel: vscode.WebviewPanel, gitService: GitService, extensionUri: vscode.Uri) {
    this.panel = panel;
    this.gitService = gitService;
    this.extensionUri = extensionUri;

    this.panel.webview.html = getWebviewContent(panel.webview, extensionUri, 'gitlog');
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
    this.panel.webview.onDidReceiveMessage(
      (msg: WebviewMessage) => this.handleMessage(msg),
      null,
      this.disposables
    );
  }

  static createOrShow(extensionUri: vscode.Uri, gitService: GitService) {
    const column = vscode.window.activeTextEditor
      ? vscode.window.activeTextEditor.viewColumn
      : undefined;

    if (GitLogPanel.currentPanel) {
      GitLogPanel.currentPanel.panel.reveal(column);
      GitLogPanel.currentPanel.refresh();
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'gitPlusLog',
      'Git Log',
      column || vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [extensionUri],
      }
    );

    GitLogPanel.currentPanel = new GitLogPanel(panel, gitService, extensionUri);
    GitLogPanel.currentPanel.refresh();
  }

  private async refresh() {
    await this.sendMessage({ type: 'setLoading', loading: true });
    try {
      // 初始化时同时加载分支列表和全量提交历史
      const [branches, commits] = await Promise.all([
        this.gitService.getBranches(),
        this.gitService.getLog(),
      ]);
      await this.sendMessage({ type: 'loadLogBranches', branches });
      await this.sendMessage({ type: 'loadCommits', commits, totalCount: commits.length });
    } catch (err) {
      vscode.window.showErrorMessage(`Git Plus: ${err}`);
    } finally {
      await this.sendMessage({ type: 'setLoading', loading: false });
    }
  }

  private async handleMessage(msg: WebviewMessage) {
    try {
      switch (msg.type) {
        case 'getLogBranches': {
          const branches = await this.gitService.getBranches();
          await this.sendMessage({ type: 'loadLogBranches', branches });
          break;
        }
        case 'getCommits': {
          await this.sendMessage({ type: 'setLoading', loading: true });
          const commits = await this.gitService.getLog({
            branch: msg.branch,
            author: msg.author,
            search: msg.search,
            maxCount: msg.maxCount,
          });
          await this.sendMessage({ type: 'loadCommits', commits, totalCount: commits.length });
          await this.sendMessage({ type: 'setLoading', loading: false });
          break;
        }
        case 'getCommitDetail': {
          const detail = await this.gitService.getCommitDetail(msg.hash);
          await this.sendMessage({ type: 'loadCommitDetail', detail });
          break;
        }
        case 'getFileDiff': {
          const diff = await this.gitService.getFileDiff(msg.hash, msg.path);
          await this.sendMessage({ type: 'loadFileDiff', path: msg.path, diff });
          break;
        }
        case 'checkout': {
          await this.gitService.checkout(msg.ref);
          vscode.window.showInformationMessage(`K-Git: 已切换到 ${msg.ref}`);
          await this.refresh();
          break;
        }
        case 'createBranch': {
          await this.gitService.createBranch(msg.name, msg.from);
          vscode.window.showInformationMessage(`K-Git: 已创建分支 ${msg.name}`);
          await this.refresh();
          break;
        }
        case 'cherryPick': {
          await this.gitService.cherryPick(msg.hash);
          vscode.window.showInformationMessage(`K-Git: 已 Cherry-pick ${msg.hash.slice(0, 7)}`);
          await this.refresh();
          break;
        }
        case 'revert': {
          await this.gitService.revert(msg.hash);
          vscode.window.showInformationMessage(`K-Git: 已 Revert ${msg.hash.slice(0, 7)}`);
          await this.refresh();
          break;
        }
        case 'showResetPicker': {
          const items: vscode.QuickPickItem[] = [
            { label: 'mixed', description: '（默认）保留工作区修改，清空暂存区' },
            { label: 'soft',  description: '保留工作区与暂存区修改' },
            { label: 'hard',  description: '丢弃所有修改，不可恢复' },
            { label: 'keep',  description: '保留工作区修改，若有冲突则中止' },
          ];
          const picked = await vscode.window.showQuickPick(items, {
            placeHolder: '选择 Reset 模式',
            title: `Reset 当前分支到 ${msg.hash.slice(0, 7)}`,
          });
          if (!picked) break;
          const mode = picked.label as 'soft' | 'mixed' | 'hard' | 'keep';
          await this.gitService.resetToCommit(msg.hash, mode);
          vscode.window.showInformationMessage(`K-Git: 已 Reset (${mode}) 到 ${msg.hash.slice(0, 7)}`);
          await this.refresh();
          break;
        }
        case 'showCreateBranchInput': {
          const name = await vscode.window.showInputBox({
            title: `新建分支（基于 ${msg.hash.slice(0, 7)}）`,
            prompt: '输入新分支名称',
            placeHolder: 'branch-name',
          });
          if (!name?.trim()) break;
          await this.gitService.createBranchAt(name.trim(), msg.hash);
          vscode.window.showInformationMessage(`K-Git: 已创建分支 ${name.trim()}`);
          await this.refresh();
          break;
        }
        case 'showCreateTagInput': {
          const name = await vscode.window.showInputBox({
            title: `新建 Tag（基于 ${msg.hash.slice(0, 7)}）`,
            prompt: '输入 Tag 名称',
            placeHolder: 'v1.0.0',
          });
          if (!name?.trim()) break;
          await this.gitService.createTag(name.trim(), msg.hash);
          vscode.window.showInformationMessage(`K-Git: 已创建 Tag ${name.trim()}`);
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
    GitLogPanel.currentPanel = undefined;
    this.panel.dispose();
    this.disposables.forEach(d => d.dispose());
    this.disposables = [];
  }
}
