import * as vscode from 'vscode';
import { App } from '../controllers/App';
import { Host, InputOptions, PickItem, ViewName } from '../controllers/host';
import { LogViews } from './LogViews';
import { connectWebview } from './webviews';

export const SIDEBAR_VIEW_ID = 'k-git.sidebarView';
/** 设置项的键的前缀。设置界面拿它当分类名显示，所以大小写和产品名一致 */
export const SETTINGS_SECTION = 'K-Git';
/** 各个编辑器标签页在 VSCode 里登记的类型名 */
const PANEL_TYPES = { diff: 'kGitDiff', merge: 'kGitMerge', rebase: 'kGitRebase' };

/** 用 VSCode 的弹窗、编辑器和 webview 面板来实现控制器需要的宿主能力 */
export class VscodeHost implements Host {
  private app?: App;
  private logViews?: LogViews;
  /** 当前打开着的 diff / merge / rebase 编辑器标签页 */
  private readonly panels = new Map<ViewName, vscode.WebviewPanel>();

  constructor(private readonly extensionUri: vscode.Uri, private readonly workspaceState: vscode.Memento) {}

  /** App 创建后调用：打开 diff / merge 面板时需要找到对应的控制器，显示日志时需要知道它在哪里 */
  bind(app: App, logViews: LogViews): void {
    this.app = app;
    this.logViews = logViews;
  }

  info(message: string): void {
    void vscode.window.showInformationMessage(`K-Git: ${message}`);
  }

  error(message: string): void {
    void vscode.window.showErrorMessage(`K-Git: ${message}`);
  }

  async confirm(message: string, confirmLabel: string, detail?: string): Promise<boolean> {
    return await vscode.window.showWarningMessage(message, { modal: true, detail }, confirmLabel) === confirmLabel;
  }

  async input(options: InputOptions): Promise<string | undefined> {
    return vscode.window.showInputBox({
      title: options.title,
      prompt: options.prompt,
      placeHolder: options.placeholder,
      value: options.value,
    });
  }

  async pick<T extends string>(title: string, items: PickItem<T>[]): Promise<T | undefined> {
    const picked = await vscode.window.showQuickPick(
      items.map(item => ({ label: item.label, description: item.description, id: item.id })),
      { title },
    );
    return picked?.id;
  }

  withProgress<T>(title: string, task: () => Promise<T>): Promise<T> {
    return Promise.resolve(vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `K-Git: ${title}` },
      task,
    ));
  }

  async openFile(absolutePath: string, line?: number): Promise<void> {
    const position = new vscode.Position(Math.max(0, (line ?? 1) - 1), 0);
    await vscode.window.showTextDocument(vscode.Uri.file(absolutePath), {
      // 焦点在 Git Log 的独立窗口时，文件也要开在主窗口（第一栏总在主窗口）
      viewColumn: this.logViews?.isWindowActive ? vscode.ViewColumn.One : undefined,
      selection: line ? new vscode.Range(position, position) : undefined,
      preserveFocus: false,
    });
  }

  async openFolder(folderPath: string): Promise<void> {
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folderPath), { forceNewWindow: true });
  }

  setting<T>(key: string, fallback: T): T {
    return vscode.workspace.getConfiguration(SETTINGS_SECTION).get<T>(key, fallback);
  }

  getState<T>(key: string, fallback: T): T {
    return this.workspaceState.get<T>(key, fallback);
  }

  setState(key: string, value: unknown): void {
    void this.workspaceState.update(key, value);
  }

  async revealView(view: ViewName, title?: string, keepFocus = false): Promise<void> {
    if (view === 'sidebar') {
      await vscode.commands.executeCommand(`${SIDEBAR_VIEW_ID}.focus`);
    } else if (view === 'log') {
      await this.logViews?.reveal();
    } else {
      this.revealPanel(view, title ?? 'K-Git', keepFocus);
    }
  }

  closeView(view: ViewName): void {
    if (view === 'log') this.logViews?.closeWindow();
    else this.panels.get(view)?.dispose();
  }

  /** 显示 diff、merge 或 rebase 标签页；已经打开就复用，只换标题 */
  private revealPanel(view: 'diff' | 'merge' | 'rebase', title: string, keepFocus: boolean): void {
    const existing = this.panels.get(view);
    if (existing) {
      existing.title = title;
      existing.reveal(vscode.ViewColumn.One, keepFocus);
      return;
    }
    if (!this.app) return;
    const controller = this.app[view];
    const panel = vscode.window.createWebviewPanel(
      PANEL_TYPES[view],
      title,
      { viewColumn: vscode.ViewColumn.One, preserveFocus: keepFocus },
      { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [this.extensionUri] },
    );
    this.panels.set(view, panel);
    const subscription = connectWebview(panel.webview, this.extensionUri, view, controller);
    // 从别的标签页切回来时，内容可能已经过期，重新读取
    panel.onDidChangeViewState(event => {
      if (event.webviewPanel.active) void controller.refresh();
    });
    panel.onDidDispose(() => {
      subscription.dispose();
      controller.disconnect();
      this.panels.delete(view);
    });
  }
}
