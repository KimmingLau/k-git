/**
 * 浏览器测试台：不启动 VSCode，直接在浏览器里跑四个界面。
 * 界面消息交给真实的控制器处理，git 操作落在一个真实的测试仓库上。
 *
 * 用法：npm run harness -- [场景名] [端口]
 */
import * as fs from 'fs';
import * as http from 'http';
import * as path from 'path';
import { ScenarioName, scenarios } from '../scripts/fixtures/build';
import { App } from '../src/controllers/App';
import { Controller } from '../src/controllers/Controller';
import { Host, InputOptions, PickItem, ViewName } from '../src/controllers/host';
import { RepositoryManager } from '../src/git/RepositoryManager';
import { UiStyle } from '../src/git/types';
import { setLocale } from '../src/i18n';
import { themeCss } from './themes';

const projectRoot = process.cwd();
const webviewDist = path.join(projectRoot, 'dist', 'webview');
const fixturesRoot = path.join(projectRoot, '.fixtures');
const port = Number(process.argv[3] ?? 5199);
/** 界面语言，可在页面上切换 */
let locale = 'zh-cn';
setLocale(locale);
/** 界面风格，可在页面上切换 */
let uiStyle: UiStyle = 'rounded';

type Channel = ViewName | 'shell';

/** 每个频道当前连着的浏览器页面（服务器推送用的长连接） */
const clients = new Map<Channel, Set<http.ServerResponse>>();

/** 向一个频道上的所有页面推送一条消息 */
function broadcast(channel: Channel, payload: unknown): void {
  for (const response of clients.get(channel) ?? []) {
    response.write(`data: ${JSON.stringify(payload)}\n\n`);
  }
}

/** 用网页上的弹窗和提示来实现控制器需要的宿主能力 */
class HarnessHost implements Host {
  private nextDialogId = 1;
  private readonly pendingDialogs = new Map<number, (value: unknown) => void>();
  private readonly state = new Map<string, unknown>();

  info(message: string): void {
    broadcast('shell', { kind: 'toast', level: 'info', message });
  }

  error(message: string): void {
    broadcast('shell', { kind: 'toast', level: 'error', message });
  }

  async confirm(message: string, confirmLabel: string, detail?: string): Promise<boolean> {
    return await this.ask({ kind: 'confirm', message, confirmLabel, detail }) === true;
  }

  async input(options: InputOptions): Promise<string | undefined> {
    return await this.ask({ kind: 'input', ...options }) as string | undefined;
  }

  async pick<T extends string>(title: string, items: PickItem<T>[]): Promise<T | undefined> {
    return await this.ask({ kind: 'pick', title, items }) as T | undefined;
  }

  async withProgress<T>(title: string, task: () => Promise<T>): Promise<T> {
    broadcast('shell', { kind: 'progress', title, running: true });
    try {
      return await task();
    } finally {
      broadcast('shell', { kind: 'progress', title, running: false });
    }
  }

  async openFile(absolutePath: string, line?: number): Promise<void> {
    broadcast('shell', { kind: 'toast', level: 'info', message: `打开文件 ${absolutePath}${line ? `:${line}` : ''}` });
  }

  async openFolder(folderPath: string): Promise<void> {
    broadcast('shell', { kind: 'toast', level: 'info', message: `在新窗口打开目录 ${folderPath}` });
  }

  setting<T>(key: string, fallback: T): T {
    return key === 'uiStyle' ? uiStyle as T : fallback;
  }

  getState<T>(key: string, fallback: T): T {
    return (this.state.get(key) as T | undefined) ?? fallback;
  }

  setState(key: string, value: unknown): void {
    this.state.set(key, value);
  }

  async revealView(view: ViewName, title?: string): Promise<void> {
    broadcast('shell', { kind: 'reveal', view, title });
  }

  closeView(view: ViewName): void {
    if (view === 'log') setLogInWindow(false);
    else broadcast('shell', { kind: 'close', view });
  }

  /** 网页上的弹窗有了结果 */
  answer(dialogId: number, value: unknown): void {
    this.pendingDialogs.get(dialogId)?.(value);
    this.pendingDialogs.delete(dialogId);
  }

  /** 让网页弹一个对话框，等用户回答 */
  private ask(dialog: Record<string, unknown>): Promise<unknown> {
    const dialogId = this.nextDialogId++;
    return new Promise(resolve => {
      this.pendingDialogs.set(dialogId, resolve);
      broadcast('shell', { ...dialog, dialogId });
    });
  }
}

const host = new HarnessHost();
const repos = new RepositoryManager();
const app = new App(repos, host);
const controllers: Record<ViewName, Controller> = {
  sidebar: app.sidebar, log: app.log, diff: app.diff, merge: app.merge, rebase: app.rebase,
};
for (const [view, controller] of Object.entries(controllers)) {
  controller.connect(message => broadcast(view as ViewName, message));
}

/** 把 Git Log 移到独立窗口（测试台里用编辑区的一个标签页代替）或移回底部 */
function setLogInWindow(inWindow: boolean): void {
  app.log.setInWindow(inWindow);
  broadcast('shell', { kind: 'logWindow', inWindow });
}

/** 重新生成指定场景的测试仓库，并让控制器指向它 */
async function loadScenario(name: ScenarioName): Promise<string> {
  const repo = scenarios[name](path.join(fixturesRoot, name));
  await repos.discover([repo.root]);
  await app.refreshAll();
  return repo.root;
}

/** 注入到每个界面里的脚本：用长连接和 POST 请求顶替 VSCode 的消息通道 */
function bridgeScript(view: ViewName): string {
  return `<script>(function () {
    var source = new EventSource('/events?channel=${view}');
    var opened = new Promise(function (resolve) { source.onopen = resolve; });
    source.onmessage = function (event) {
      window.dispatchEvent(new MessageEvent('message', { data: JSON.parse(event.data) }));
    };
    var state;
    window.acquireVsCodeApi = function () {
      return {
        postMessage: function (message) {
          opened.then(function () {
            fetch('/message?view=${view}', { method: 'POST', body: JSON.stringify(message) });
          });
        },
        getState: function () { return state; },
        setState: function (next) { state = next; },
      };
    };
  })();</script>`;
}

function readBody(request: http.IncomingMessage): Promise<string> {
  return new Promise(resolve => {
    const chunks: Buffer[] = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

const contentTypes: Record<string, string> = {
  '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8',
  '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.map': 'application/json',
};

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url ?? '/', `http://localhost:${port}`);
  const send = (status: number, body: string, type = 'text/plain; charset=utf-8') => {
    response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    response.end(body);
  };

  try {
    if (url.pathname === '/') {
      send(200, fs.readFileSync(path.join(projectRoot, 'harness', 'shell.html'), 'utf8'), contentTypes['.html']);
    } else if (url.pathname === '/theme.css') {
      send(200, themeCss(url.searchParams.get('theme') === 'light' ? 'light' : 'dark'), contentTypes['.css']);
    } else if (url.pathname.startsWith('/view/')) {
      const view = url.pathname.slice('/view/'.length) as ViewName;
      const theme = url.searchParams.get('theme') ?? 'dark';
      const html = fs.readFileSync(path.join(webviewDist, 'src', view, 'index.html'), 'utf8')
        .replace(/<html lang="[^"]*">/, `<html lang="${locale}" data-style="${uiStyle}" data-log-place="${url.searchParams.get('place') ?? 'panel'}">`)
        .replace('<head>', `<head><link rel="stylesheet" href="/theme.css?theme=${theme}">${bridgeScript(view)}`);
      send(200, html, contentTypes['.html']);
    } else if (url.pathname.startsWith('/assets/')) {
      const filePath = path.join(webviewDist, url.pathname);
      response.writeHead(200, { 'Content-Type': contentTypes[path.extname(filePath)] ?? 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(response);
    } else if (url.pathname === '/events') {
      const channel = url.searchParams.get('channel') as Channel;
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      response.write(': connected\n\n');
      if (!clients.has(channel)) clients.set(channel, new Set());
      clients.get(channel)?.add(response);
      request.on('close', () => clients.get(channel)?.delete(response));
    } else if (url.pathname === '/message' && request.method === 'POST') {
      const view = url.searchParams.get('view') as ViewName;
      const message = JSON.parse(await readBody(request));
      // 不等处理完就应答：处理过程中可能要弹对话框等用户回答
      void controllers[view].receive(message);
      send(200, 'ok');
    } else if (url.pathname === '/answer' && request.method === 'POST') {
      const { dialogId, value } = JSON.parse(await readBody(request));
      host.answer(dialogId, value);
      send(200, 'ok');
    } else if (url.pathname === '/scenario' && request.method === 'POST') {
      const name = url.searchParams.get('name') as ScenarioName;
      send(200, await loadScenario(name));
    } else if (url.pathname === '/locale' && request.method === 'POST') {
      locale = url.searchParams.get('value') === 'en' ? 'en' : 'zh-cn';
      setLocale(locale);
      send(200, locale);
    } else if (url.pathname === '/log-window' && request.method === 'POST') {
      setLogInWindow(!app.log.inWindow);
      send(200, 'ok');
    } else if (url.pathname === '/style' && request.method === 'POST') {
      uiStyle = uiStyle === 'capsule' ? 'rounded' : 'capsule';
      app.applyUiStyle();
      send(200, uiStyle);
    } else if (url.pathname === '/info') {
      send(200, JSON.stringify({ scenarios: Object.keys(scenarios), repo: repos.active?.root, locale }), 'application/json');
    } else {
      send(404, 'not found');
    }
  } catch (error) {
    send(500, String(error));
  }
});

const initialScenario = (process.argv[2] ?? 'playground') as ScenarioName;
loadScenario(initialScenario).then(root => {
  server.listen(port, '127.0.0.1', () => {
    console.log(`K-Git 测试台: http://localhost:${port}/`);
    console.log(`测试仓库: ${root}`);
  });
});
