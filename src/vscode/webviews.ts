import * as vscode from 'vscode';
import { Controller } from '../controllers/Controller';
import { LogPlace } from '../git/types';
import { getWebviewContent } from '../utils/webviewHelper';

/** webview 应用的名字，对应 webview-ui/src 下的目录 */
export type WebviewAppName = 'sidebar' | 'log' | 'diff' | 'merge' | 'rebase';

/** 给 webview 装上页面，并把它和控制器接通：界面消息交给控制器，控制器的消息发给界面 */
export function connectWebview(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  appName: WebviewAppName,
  controller: Controller,
  logPlace?: LogPlace,
): vscode.Disposable {
  webview.options = { enableScripts: true, localResourceRoots: [extensionUri] };
  webview.html = getWebviewContent(webview, extensionUri, appName, vscode.env.language, controller.uiStyle, logPlace);
  controller.connect(message => { void webview.postMessage(message); });
  return webview.onDidReceiveMessage(message => controller.receive(message));
}

/** 把一个控制器显示成侧边栏或底部面板里的常驻视图 */
export class ControllerViewProvider implements vscode.WebviewViewProvider {
  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly appName: WebviewAppName,
    private readonly controller: Controller,
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    const subscription = connectWebview(webviewView.webview, this.extensionUri, this.appName, this.controller);
    // 视图从隐藏变回可见时，数据可能已经过期，重新读取
    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) void this.controller.refresh();
    });
    webviewView.onDidDispose(() => {
      subscription.dispose();
      this.controller.disconnect();
    });
  }
}
