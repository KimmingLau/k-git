import * as vscode from 'vscode';
import { GitService } from '../git/GitService';
import { getWebviewContent } from '../utils/webviewHelper';
import { WebviewMessage, ExtensionMessage } from '../git/types';

/**
 * 统一主面板：上半 Commit + 下半 Git Log
 */
export class MainPanel {
  static currentPanel: MainPanel | undefined;
  private readonly panel: vscode.WebviewPanel;
  private readonly gitService: GitService;
  private readonly extensionUri: vscode.Uri;
  private disposables: vscode.Disposable[] = [];

  private constructor(panel: vscode.WebviewPanel, gitService: GitService, extensionUri: vscode.Uri) {
    this.panel = panel;
    this.gitService = gitService;
    this.extensionUri = extensionUri;

    this.panel.webview.html = getWebviewContent(panel.webview, extensionUri, 'main');
    this.panel.onDidDispose(() => this.dispose(), null, this.disposables);
    this.panel.webview.onDidReceiveMessage(
      (msg: WebviewMessage) => this.handleMessage(msg),
      null,
      this.disposables
    );
  }

  static createOrShow(extensionUri: vscode.Uri, gitService: GitService, initialBranch?: string) {
    if (MainPanel.currentPanel) {
      MainPanel.currentPanel.panel.reveal();
      if (initialBranch) {
        MainPanel.currentPanel.refreshAll(initialBranch);
      } else {
        MainPanel.currentPanel.refreshAll();
      }
      return;
    }

    const panel = vscode.window.createWebviewPanel(
      'gitPlusMain',
      'Git Plus',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [extensionUri],
      }
    );

    MainPanel.currentPanel = new MainPanel(panel, gitService, extensionUri);
    MainPanel.currentPanel.refreshAll(initialBranch);
  }

  private async refreshAll(initialBranch?: string) {
    await this.send({ type: 'setLoading', loading: true });
    try {
      const [files, branches, commits] = await Promise.all([
        this.gitService.getStatus(),
        this.gitService.getBranches(),
        this.gitService.getLog({ branch: initialBranch }),
      ]);
      await this.send({ type: 'loadStatus', files });
      await this.send({ type: 'loadLogBranches', branches });
      await this.send({ type: 'loadCommits', commits, totalCount: commits.length });
    } catch (err) {
      vscode.window.showErrorMessage(`Git Plus: ${err}`);
    } finally {
      await this.send({ type: 'setLoading', loading: false });
    }
  }

  private async handleMessage(msg: WebviewMessage) {
    try {
      switch (msg.type) {
        // ── Commit 区 ────────────────────────────────────────
        case 'getStatus': {
          const files = await this.gitService.getStatus();
          await this.send({ type: 'loadStatus', files });
          break;
        }
        case 'getFileDiff': {
          const diff = await this.gitService.getFileDiff(msg.hash, msg.path);
          await this.send({ type: 'loadFileDiff', path: msg.path, diff });
          break;
        }
        case 'stageFile':   await this.gitService.stageFile(msg.path);   await this.refreshStatus(); break;
        case 'unstageFile': await this.gitService.unstageFile(msg.path); await this.refreshStatus(); break;
        case 'stageAll':    await this.gitService.stageAll();            await this.refreshStatus(); break;
        case 'unstageAll':  await this.gitService.unstageAll();          await this.refreshStatus(); break;
        case 'commit': {
          await this.gitService.commit(msg.message, msg.amend, msg.signoff);
          await this.send({ type: 'operationResult', success: true, message: msg.amend ? 'Commit amended' : 'Committed!' });
          await this.refreshAll();
          break;
        }

        // ── Log 区 ───────────────────────────────────────────
        case 'getLogBranches': {
          const branches = await this.gitService.getBranches();
          await this.send({ type: 'loadLogBranches', branches });
          break;
        }
        case 'getCommits': {
          await this.send({ type: 'setLoading', loading: true });
          const commits = await this.gitService.getLog({
            branch: msg.branch,
            author: msg.author,
            search: msg.search,
            maxCount: msg.maxCount,
          });
          await this.send({ type: 'loadCommits', commits, totalCount: commits.length });
          await this.send({ type: 'setLoading', loading: false });
          break;
        }
        case 'getCommitDetail': {
          const detail = await this.gitService.getCommitDetail(msg.hash);
          await this.send({ type: 'loadCommitDetail', detail });
          break;
        }

        // ── 分支操作 ─────────────────────────────────────────
        case 'checkout': {
          await this.gitService.checkout(msg.ref);
          await this.send({ type: 'operationResult', success: true, message: `Checked out ${msg.ref}` });
          await this.refreshAll();
          break;
        }
        case 'createBranch': {
          await this.gitService.createBranch(msg.name, msg.from);
          await this.send({ type: 'operationResult', success: true, message: `Created branch ${msg.name}` });
          await this.refreshAll();
          break;
        }
        case 'deleteBranch': {
          await this.gitService.deleteBranch(msg.name, msg.force);
          await this.send({ type: 'operationResult', success: true, message: `Deleted ${msg.name}` });
          await this.refreshAll();
          break;
        }
        case 'merge': {
          await this.gitService.merge(msg.branch);
          await this.send({ type: 'operationResult', success: true, message: `Merged ${msg.branch}` });
          await this.refreshAll();
          break;
        }
        case 'rebase': {
          await this.gitService.rebase(msg.branch);
          await this.send({ type: 'operationResult', success: true, message: `Rebased onto ${msg.branch}` });
          await this.refreshAll();
          break;
        }
        case 'push': {
          await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'Git Plus: Pushing…' },
            () => this.gitService.push('origin', msg.branch)
          );
          await this.send({ type: 'operationResult', success: true, message: 'Pushed successfully' });
          await this.refreshAll();
          break;
        }
        case 'pull': {
          await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'Git Plus: Pulling…' },
            () => this.gitService.pull('origin', msg.branch)
          );
          await this.send({ type: 'operationResult', success: true, message: 'Pulled successfully' });
          await this.refreshAll();
          break;
        }
        case 'cherryPick': {
          await this.gitService.cherryPick(msg.hash);
          await this.send({ type: 'operationResult', success: true, message: `Cherry-picked ${msg.hash.slice(0, 7)}` });
          await this.refreshAll();
          break;
        }
        case 'revert': {
          await this.gitService.revert(msg.hash);
          await this.send({ type: 'operationResult', success: true, message: `Reverted ${msg.hash.slice(0, 7)}` });
          await this.refreshAll();
          break;
        }
      }
    } catch (err) {
      await this.send({ type: 'operationResult', success: false, message: String(err) });
      vscode.window.showErrorMessage(`Git Plus: ${err}`);
    }
  }

  private async refreshStatus() {
    const files = await this.gitService.getStatus();
    await this.send({ type: 'loadStatus', files });
  }

  private send(msg: ExtensionMessage): Thenable<boolean> {
    return this.panel.webview.postMessage(msg);
  }

  private dispose() {
    MainPanel.currentPanel = undefined;
    this.panel.dispose();
    this.disposables.forEach(d => d.dispose());
    this.disposables = [];
  }
}
