import * as vscode from 'vscode';
import { App } from './controllers/App';
import { getBranches } from './git/branches';
import { fetchAll } from './git/remote';
import { DEFAULT_SCAN_DEPTH, Repository, RepositoryManager, toRepoPath } from './git/RepositoryManager';
import { getConflictedFiles } from './git/status';
import { setLocale, t } from './i18n';
import { Annotator } from './vscode/annotate';
import { registerFileCommands } from './vscode/fileCommands';
import { LOG_PANEL_TYPE, LOG_VIEW_ID, LogViews } from './vscode/LogViews';
import { replaceSourceControl } from './vscode/replaceSourceControl';
import { SETTINGS_SECTION, SIDEBAR_VIEW_ID, VscodeHost } from './vscode/VscodeHost';
import { ControllerViewProvider } from './vscode/webviews';

/** .git 目录里这些文件变了，说明提交、分支或暂存区有变化 */
const GIT_STATE_FILE = /[\\/](HEAD|index|ORIG_HEAD|MERGE_HEAD|CHERRY_PICK_HEAD|REVERT_HEAD|packed-refs)$|[\\/]refs[\\/]|[\\/]rebase-(merge|apply)([\\/]|$)/;

export async function activate(context: vscode.ExtensionContext) {
  console.log('K-Git: activating...');
  setLocale(vscode.env.language);

  const repos = new RepositoryManager();
  const scanDepth = vscode.workspace.getConfiguration(SETTINGS_SECTION).get('repositoryScanDepth', DEFAULT_SCAN_DEPTH);
  await repos.discover((vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath), scanDepth);
  console.log(`K-Git: found ${repos.all.length} repositories (searched ${scanDepth} folder levels deep)`);
  if (!repos.active) {
    vscode.window.showWarningMessage(`K-Git: ${t('No git repository found in the workspace')}`);
    return;
  }

  const host = new VscodeHost(context.extensionUri, context.workspaceState);
  const app = new App(repos, host);
  const logViews = new LogViews(context.extensionUri, app.log);
  host.bind(app, logViews);

  const viewOptions = { webviewOptions: { retainContextWhenHidden: true } };
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      SIDEBAR_VIEW_ID, new ControllerViewProvider(context.extensionUri, 'sidebar', app.sidebar), viewOptions),
    vscode.window.registerWebviewViewProvider(LOG_VIEW_ID, logViews, viewOptions),
    // 上次退出时独立窗口还开着的话，编辑器启动后会恢复它
    vscode.window.registerWebviewPanelSerializer(LOG_PANEL_TYPE, logViews),
  );

  for (const repository of repos.all) {
    context.subscriptions.push(...watchRepository(repository, app));
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('k-git.showLog', (branch?: string) => app.log.showBranch(branch)),
    vscode.commands.registerCommand('k-git.openLogWindow', () => logViews.openWindow()),
    vscode.commands.registerCommand('k-git.openCommit', () => host.revealView('sidebar')),
    vscode.commands.registerCommand('k-git.openMerge', (filePath?: string) => {
      if (repos.active) return app.merge.show(repos.active, filePath);
    }),
    vscode.commands.registerCommand('k-git.refreshBranches', () => app.refreshAll()),
    vscode.commands.registerCommand('k-git.fetchAll', () => app.sidebar.receive({ type: 'repoAction', action: 'fetch' })),
    vscode.commands.registerCommand('k-git.updateProject', () => app.sidebar.receive({ type: 'repoAction', action: 'update' })),
    vscode.commands.registerCommand('k-git.push', () => app.sidebar.receive({ type: 'repoAction', action: 'push' })),
    vscode.commands.registerCommand('k-git.switchBranch', () => switchBranch(app, repos)),
    vscode.workspace.onDidSaveTextDocument(document => app.diff.onFileSaved(document.uri.fsPath)),
    vscode.workspace.onDidOpenTextDocument(document => offerMergeEditor(document, repos)),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration(`${SETTINGS_SECTION}.uiStyle`)) app.applyUiStyle();
    }),
  );

  // 标注（Annotate）以及文件右键菜单里的命令
  const annotator = new Annotator(repos);
  context.subscriptions.push(annotator, ...registerFileCommands(app, repos, annotator));

  // 定时在后台获取远程的更新（设置为 0 表示不自动获取）。失败了不打扰用户，下次再试
  const autoFetchMinutes = host.setting('autoFetchInterval', 0);
  if (autoFetchMinutes > 0) {
    const timer = setInterval(async () => {
      for (const repository of repos.all) await fetchAll(repository.git).catch(() => undefined);
      await app.refreshAll();
    }, autoFetchMinutes * 60_000);
    context.subscriptions.push({ dispose: () => clearInterval(timer) });
  }

  // 状态栏上显示当前分支，点击可以切换
  const branchItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 99);
  branchItem.command = 'k-git.switchBranch';
  const updateBranchItem = debounce(() => void showCurrentBranch(branchItem, repos), 300);
  context.subscriptions.push(branchItem);
  for (const repository of repos.all) {
    const headWatcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(repository.gitDir), '{HEAD,refs/**,FETCH_HEAD}'));
    headWatcher.onDidChange(updateBranchItem);
    headWatcher.onDidCreate(updateBranchItem);
    headWatcher.onDidDelete(updateBranchItem);
    context.subscriptions.push(headWatcher);
  }
  updateBranchItem();

  // 不等它完成：在 Cursor 里可能要等一会儿
  void replaceSourceControl(context.globalState, async () => {
    await host.revealView('log');
    await host.revealView('sidebar');
  });

  console.log('K-Git: activated');
}

export function deactivate() {
  // 所有资源都登记在 context.subscriptions 里，由 VSCode 自动释放
}

/**
 * 监听仓库里的文件变化并刷新界面。
 * .git 里的状态文件变了刷新全部界面；工作区文件变了只刷新提交面板。
 */
function watchRepository(repository: Repository, app: App): vscode.Disposable[] {
  const refreshAll = debounce(() => void app.refreshAll(), 300);
  const refreshStatus = debounce(() => void app.sidebar.refresh(), 500);

  const onChange = (uri: vscode.Uri) => {
    const filePath = uri.fsPath;
    if (filePath.endsWith('.lock')) return;
    if (/[\\/]\.git[\\/]/.test(filePath) || filePath.startsWith(repository.gitDir)) {
      if (GIT_STATE_FILE.test(filePath)) refreshAll();
    } else if (!/[\\/]node_modules[\\/]/.test(filePath)) {
      refreshStatus();
    }
  };

  const watchedFolders = [repository.root];
  // 子模块和 worktree 的 .git 目录不在仓库根目录下，要单独监听
  if (!repository.gitDir.startsWith(repository.root)) watchedFolders.push(repository.gitDir);

  return watchedFolders.map(folder => {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), '**/*'));
    watcher.onDidChange(onChange);
    watcher.onDidCreate(onChange);
    watcher.onDidDelete(onChange);
    return watcher;
  });
}

/** 打开的文件如果还有没解决的合并冲突，提示用合并编辑器打开 */
async function offerMergeEditor(document: vscode.TextDocument, repos: RepositoryManager): Promise<void> {
  if (document.uri.scheme !== 'file' || !document.getText().includes('<<<<<<< ')) return;
  const repository = repos.findByFile(document.uri.fsPath);
  if (!repository) return;
  const relativePath = toRepoPath(repository, document.uri.fsPath);
  if (!(await getConflictedFiles(repository.git)).includes(relativePath)) return;

  const openLabel = t('Open Merge Editor');
  const action = await vscode.window.showInformationMessage(`K-Git: ${t('{0} has unresolved conflicts', relativePath)}`, openLabel);
  if (action === openLabel) {
    await vscode.commands.executeCommand('k-git.openMerge', relativePath);
  }
}

/** 在状态栏上显示当前分支，以及有多少提交待推送、待拉取 */
async function showCurrentBranch(item: vscode.StatusBarItem, repos: RepositoryManager): Promise<void> {
  const repository = repos.active;
  if (!repository) return;
  const current = (await getBranches(repository.git)).find(branch => branch.isHead);
  const counts = [current?.ahead ? `↑${current.ahead}` : '', current?.behind ? `↓${current.behind}` : ''].filter(Boolean).join(' ');
  item.text = `$(git-branch) ${current?.name ?? t('Detached HEAD')}${counts ? ` ${counts}` : ''}`;
  item.tooltip = t('K-Git: Switch Branch');
  item.show();
}

/** 弹出分支列表，选一个切换过去 */
async function switchBranch(app: App, repos: RepositoryManager): Promise<void> {
  const repository = repos.active;
  if (!repository) return;
  const all = await getBranches(repository.git);
  const picked = await vscode.window.showQuickPick(
    all.filter(branch => !branch.isHead).map(branch => ({
      label: `${branch.isRemote ? '$(cloud)' : '$(git-branch)'} ${branch.name}`,
      description: branch.worktreePath ? `worktree: ${branch.worktreePath}` : branch.lastCommitSubject,
      branch,
    })),
    { title: t('K-Git: Switch Branch'), matchOnDescription: true },
  );
  if (picked) {
    await app.sidebar.receive({ type: 'branchAction', action: 'checkout', name: picked.branch.name, remote: picked.branch.isRemote });
  }
}

/** 短时间内多次触发只执行最后一次 */
function debounce(task: () => void, delayMs: number): () => void {
  let timer: NodeJS.Timeout | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(task, delayMs);
  };
}
