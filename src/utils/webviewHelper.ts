import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { LogPlace, UiStyle } from '../git/types';

export function getWebviewContent(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  appName: string, // 'sidebar' | 'log' | 'diff' | 'merge' | 'rebase'
  locale: string, // 界面语言，写到 <html lang> 上，页面据此显示中文或英文
  uiStyle: UiStyle, // 界面风格，写到 <html data-style> 上，tokens.css 据此选用一套形状变量
  logPlace: LogPlace = 'panel', // Git Log 页面显示在哪里，写到 <html data-log-place> 上；其他页面用不到
): string {
  const webviewDistRoot = vscode.Uri.joinPath(extensionUri, 'dist', 'webview');
  const htmlPath = path.join(webviewDistRoot.fsPath, 'src', appName, 'index.html');

  if (!fs.existsSync(htmlPath)) {
    return getDevFallbackHtml(appName);
  }

  let html = fs.readFileSync(htmlPath, 'utf-8');
  html = html.replace(/<html lang="[^"]*">/, `<html lang="${locale}" data-style="${uiStyle}" data-log-place="${logPlace}">`);

  // Convert absolute asset paths (/assets/...) to webview URIs
  const assetsUri = webview.asWebviewUri(
    vscode.Uri.joinPath(webviewDistRoot, 'assets')
  );
  html = html.replace(/\/(assets\/[^"']+)/g, `${assetsUri.toString().replace(/\/assets$/, '')}/$1`);

  // Also handle any remaining relative paths
  html = html.replace(
    /(src|href)="(?!http|\/\/)([^"]+)"/g,
    (_match, attr, value) => {
      if (value.startsWith('/')) return `${attr}="${value}"`;
      const assetUri = webview.asWebviewUri(
        vscode.Uri.joinPath(webviewDistRoot, value)
      );
      return `${attr}="${assetUri}"`;
    }
  );

  // Add CSP
  const nonce = getNonce();
  html = html.replace(
    '<head>',
    `<head>
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}' ${webview.cspSource}; img-src ${webview.cspSource} data:; font-src ${webview.cspSource};">`
  );

  // Add nonce to module scripts
  html = html.replace(/<script type="module"/g, `<script nonce="${nonce}" type="module"`);
  html = html.replace(/<script crossorigin/g, `<script nonce="${nonce}" crossorigin`);

  return html;
}

/** Fallback HTML when webview build doesn't exist yet (dev mode) */
function getDevFallbackHtml(appName: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Git Plus – ${appName}</title>
  <style>
    body {
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
      display: flex; align-items: center; justify-content: center;
      height: 100vh; margin: 0; flex-direction: column; gap: 12px;
    }
    .spinner {
      width: 32px; height: 32px;
      border: 3px solid var(--vscode-foreground);
      border-top-color: transparent; border-radius: 50%;
      animation: spin 0.8s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    p { color: var(--vscode-descriptionForeground); font-size: 13px; }
  </style>
</head>
<body>
  <div class="spinner"></div>
  <p>Building webview UI for <strong>${appName}</strong>...</p>
  <p>Run <code>npm run build:webview</code> to generate the UI.</p>
  <script>
    const vscode = acquireVsCodeApi();
    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
}

function getNonce(): string {
  let text = '';
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
