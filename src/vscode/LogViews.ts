import * as vscode from 'vscode';
import { LogController } from '../controllers/LogController';
import { getWebviewContent } from '../utils/webviewHelper';
import { connectWebview } from './webviews';

export const LOG_VIEW_ID = 'git-plus.logView';
/** 独立窗口里的 Git Log 标签页在 VSCode 里登记的类型名；package.json 的 activationEvents 里也有它 */
export const LOG_PANEL_TYPE = 'gitPlusLog';
/** package.json 用它决定要不要显示"在新窗口中打开"按钮 */
const IN_WINDOW_CONTEXT = 'git-plus.logInWindow';
/** 等新标签页打开的最长时间 */
const OPEN_TIMEOUT_MS = 5000;

/**
 * 管理 Git Log 显示在哪里：平时在底部面板，也可以移到独立窗口。
 * VSCode 只能把编辑器标签页移到新窗口，不能移底部面板里的视图，
 * 所以独立窗口里的日志是另开的一个标签页。同一时间只有一边连着控制器，另一边只显示提示。
 */
export class LogViews implements vscode.WebviewViewProvider, vscode.WebviewPanelSerializer {
  /** 底部面板里的视图；用户还没打开过底部面板时没有 */
  private view?: vscode.WebviewView;
  private viewConnection?: vscode.Disposable;
  /** 独立窗口里的标签页；日志在底部面板时没有 */
  private panel?: vscode.WebviewPanel;

  constructor(private readonly extensionUri: vscode.Uri, private readonly controller: LogController) {}

  /** 键盘焦点是否在独立窗口里 */
  get isWindowActive(): boolean {
    return this.panel?.active ?? false;
  }

  /** 底部面板第一次显示时，由 VSCode 调用 */
  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.loadView();
    // 视图从隐藏变回可见时，数据可能已经过期，重新读取
    view.onDidChangeVisibility(() => {
      if (view.visible && !this.panel) void this.controller.refresh();
    });
    view.onDidDispose(() => {
      this.viewConnection?.dispose();
      this.view = undefined;
      if (!this.panel) this.controller.disconnect();
    });
  }

  /** 编辑器重启后恢复独立窗口时，由 VSCode 调用 */
  async deserializeWebviewPanel(panel: vscode.WebviewPanel): Promise<void> {
    this.usePanel(panel);
  }

  /** 把 Git Log 移到独立窗口；已经在独立窗口里就切过去 */
  async openWindow(): Promise<void> {
    if (this.panel) {
      await this.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      LOG_PANEL_TYPE, 'Git Log', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
    this.usePanel(panel);
    // 移动命令只对当前标签页有效，所以要等日志成为当前标签页，否则会把别的文件移走
    if (await waitUntilLogTabIsActive()) {
      await vscode.commands.executeCommand('workbench.action.moveEditorToNewWindow');
    }
  }

  /** 关掉独立窗口，Git Log 回到底部面板 */
  closeWindow(): void {
    this.panel?.dispose();
  }

  /** 显示 Git Log：它在哪里就切到哪里 */
  async reveal(): Promise<void> {
    // 要带上它自己所在的栏，否则可能被移到主窗口
    if (this.panel) this.panel.reveal(this.panel.viewColumn);
    else await vscode.commands.executeCommand(`${LOG_VIEW_ID}.focus`);
  }

  /** 让这个标签页显示日志，底部面板换成提示；标签页关掉后还原 */
  private usePanel(panel: vscode.WebviewPanel): void {
    this.panel = panel;
    panel.iconPath = vscode.Uri.joinPath(this.extensionUri, 'media', 'git-plus.svg');
    this.controller.setInWindow(true);
    const connection = connectWebview(panel.webview, this.extensionUri, 'log', this.controller, 'window');
    this.loadView();
    void vscode.commands.executeCommand('setContext', IN_WINDOW_CONTEXT, true);
    panel.onDidDispose(() => {
      connection.dispose();
      this.panel = undefined;
      this.controller.disconnect();
      this.controller.setInWindow(false);
      this.loadView();
      void vscode.commands.executeCommand('setContext', IN_WINDOW_CONTEXT, false);
    });
  }

  /** 给底部面板装上日志页面；日志在独立窗口里时装上提示页面 */
  private loadView(): void {
    this.viewConnection?.dispose();
    if (!this.view) return;
    const { webview } = this.view;
    if (this.panel) {
      webview.options = { enableScripts: true, localResourceRoots: [this.extensionUri] };
      webview.html = getWebviewContent(webview, this.extensionUri, 'log', vscode.env.language, this.controller.uiStyle, 'moved');
      this.viewConnection = webview.onDidReceiveMessage(message => this.controller.receive(message));
    } else {
      this.viewConnection = connectWebview(webview, this.extensionUri, 'log', this.controller, 'panel');
    }
  }
}

/** 等 Git Log 成为当前标签页；超时还没有就返回 false */
function waitUntilLogTabIsActive(): Promise<boolean> {
  const isActive = () => {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    // VSCode 会在类型名前面加上自己的前缀
    return input instanceof vscode.TabInputWebview && input.viewType.endsWith(LOG_PANEL_TYPE);
  };
  if (isActive()) return Promise.resolve(true);
  return new Promise(resolve => {
    const finish = (active: boolean) => {
      clearTimeout(timer);
      subscription.dispose();
      resolve(active);
    };
    const subscription = vscode.window.tabGroups.onDidChangeTabs(() => { if (isActive()) finish(true); });
    const timer = setTimeout(() => finish(false), OPEN_TIMEOUT_MS);
  });
}
