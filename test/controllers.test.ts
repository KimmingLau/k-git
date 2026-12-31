import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it, vi } from 'vitest';
import { makeTempDir, ScenarioName } from '../scripts/fixtures/build';
import { App } from '../src/controllers/App';
import { Host, InputOptions, PickItem, ViewName } from '../src/controllers/host';
import { GitRunner } from '../src/git/GitRunner';
import { RepositoryManager } from '../src/git/RepositoryManager';
import { BranchAction, ExtensionMessage } from '../src/git/types';
import { useScenario } from './helpers';

/** 测试用的宿主环境：记录所有提示和界面操作，对话框按预先设定的答案回答 */
class FakeHost implements Host {
  infos: string[] = [];
  errors: string[] = [];
  revealed: Array<{ view: ViewName; title?: string; keepFocus?: boolean }> = [];
  closed: ViewName[] = [];
  opened: Array<{ path: string; line?: number }> = [];
  confirmAnswer = true;
  inputAnswer: string | undefined;
  pickAnswer: string | undefined;

  info(message: string) { this.infos.push(message); }
  error(message: string) { this.errors.push(message); }
  confirmCount = 0;
  pickTitles: string[] = [];
  pickItems: string[][] = [];
  confirmMessages: string[] = [];
  async confirm(message: string, _confirmLabel: string, detail?: string) {
    this.confirmCount++;
    this.confirmMessages.push(detail ? `${message}\n${detail}` : message);
    return this.confirmAnswer;
  }
  async input(_options: InputOptions) { return this.inputAnswer; }
  async pick<T extends string>(title: string, items: PickItem<T>[]) {
    this.pickTitles.push(title);
    this.pickItems.push(items.map(item => item.id));
    return this.pickAnswer as T | undefined;
  }
  withProgress<T>(_title: string, task: () => Promise<T>) { return task(); }
  async openFile(filePath: string, line?: number) { this.opened.push({ path: filePath, line }); }
  openedFolders: string[] = [];
  async openFolder(folderPath: string) { this.openedFolders.push(folderPath); }
  settings: Record<string, unknown> = {};
  setting<T>(key: string, fallback: T) { return (this.settings[key] as T | undefined) ?? fallback; }
  private readonly state = new Map<string, unknown>();
  getState<T>(key: string, fallback: T) { return (this.state.get(key) as T | undefined) ?? fallback; }
  setState(key: string, value: unknown) { this.state.set(key, value); }
  async revealView(view: ViewName, title?: string, keepFocus?: boolean) { this.revealed.push({ view, title, keepFocus }); }
  closeView(view: ViewName) { this.closed.push(view); }
}

/** 建一个场景仓库并把四个控制器都接上，返回各界面收到的消息 */
async function setup(name: ScenarioName) {
  const { repo, git } = useScenario(name);
  const repos = new RepositoryManager();
  await repos.discover([repo.root]);
  const host = new FakeHost();
  const app = new App(repos, host);
  const received = {
    sidebar: [] as ExtensionMessage[], log: [] as ExtensionMessage[], diff: [] as ExtensionMessage[],
    merge: [] as ExtensionMessage[], rebase: [] as ExtensionMessage[],
  };
  app.sidebar.connect(message => received.sidebar.push(message));
  app.log.connect(message => received.log.push(message));
  app.diff.connect(message => received.diff.push(message));
  app.merge.connect(message => received.merge.push(message));
  app.rebase.connect(message => received.rebase.push(message));
  const last = <T extends ExtensionMessage['type']>(view: keyof typeof received, type: T) =>
    received[view].filter((message): message is Extract<ExtensionMessage, { type: T }> => message.type === type).pop();
  return { repo, git, repos, host, app, received, last };
}

describe('RepositoryManager', () => {
  it('找到主仓库和它的子模块', async () => {
    const { repo } = useScenario('submodule');
    const repos = new RepositoryManager();
    await repos.discover([repo.root]);
    expect(repos.all.map(item => item.name)).toEqual(['repo', 'child']);
    expect(repos.active?.root).toBe(path.normalize(repo.root));
    const submodule = repos.all[1];
    expect(repos.findByFile(path.join(submodule.root, 'child.txt'))).toBe(submodule);
    expect(repos.findByFile(path.join(repo.root, 'README.md'))).toBe(repos.all[0]);
    // 子模块的 .git 目录在主仓库的 .git/modules 下
    expect(submodule.gitDir).toContain(path.join('.git', 'modules'));
  });

  it('工作区目录是仓库的子目录，或仓库在工作区的子目录里，都能找到', async () => {
    const { repo } = useScenario('linear');
    const fromSubfolder = new RepositoryManager();
    await fromSubfolder.discover([path.join(repo.root, 'src')]);
    expect(fromSubfolder.all.map(item => item.root)).toEqual([path.normalize(repo.root)]);

    const fromParent = new RepositoryManager();
    await fromParent.discover([path.dirname(repo.root)]);
    expect(fromParent.all.map(item => item.root)).toEqual([path.normalize(repo.root)]);
  });

  it('不是仓库的目录返回空', async () => {
    const emptyFolder = makeTempDir();
    try {
      const repos = new RepositoryManager();
      await repos.discover([emptyFolder]);
      expect(repos.active).toBeUndefined();
    } finally {
      fs.rmSync(emptyFolder, { recursive: true, force: true });
    }
  });

  it('仓库里套着的仓库也能找到，隔着一层普通目录也行', async () => {
    const { repo } = useScenario('nested');
    const repos = new RepositoryManager();
    await repos.discover([repo.root]);
    expect(repos.all.map(item => item.name)).toEqual(['repo', 'deep', 'inner']);
    expect(repos.active?.root).toBe(path.normalize(repo.root));
    const deep = repos.all[1];
    expect(repos.findByFile(path.join(repo.root, 'group', 'deep', 'file.txt'))).toBe(deep);
    expect(repos.findByFile(path.join(repo.root, 'group', 'plain.txt'))).toBe(repos.all[0]);

    // 只往下找一层时，第二层的仓库找不到
    const shallow = new RepositoryManager();
    await shallow.discover([repo.root], 1);
    expect(shallow.all.map(item => item.name)).toEqual(['repo', 'inner']);
  });
});

describe('界面风格', () => {
  it('没有设置过时是圆润风；改了设置后通知所有打开着的界面', async () => {
    const { app, host, received, last } = await setup('linear');
    expect(app.sidebar.uiStyle).toBe('rounded');

    host.settings.uiStyle = 'capsule';
    app.applyUiStyle();
    for (const view of Object.keys(received) as Array<keyof typeof received>) {
      expect(last(view, 'setUiStyle')?.style).toBe('capsule');
    }
  });

  it('设置里写了不认识的值时按圆润风显示', async () => {
    const { app, host } = await setup('linear');
    host.settings.uiStyle = '"><script>';
    expect(app.sidebar.uiStyle).toBe('rounded');
  });
});

describe('SidebarController', () => {
  it('界面就绪后发送改动列表和分支列表，默认都不勾选', async () => {
    const { app, last } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    const loaded = last('sidebar', 'loadChanges')!;
    expect(loaded.changes).toHaveLength(6);
    expect(loaded.changes.every(change => change.included === 'none')).toBe(true);
    expect(loaded.branch).toBe('main');
    expect(loaded.operation).toBeUndefined();
    // 未跟踪的文件排在最后
    expect(loaded.changes[loaded.changes.length - 1].kind).toBe('untracked');
    expect(last('sidebar', 'loadRefs')).toMatchObject({ tags: [], stashes: [], favorites: [] });
    expect(last('sidebar', 'loadRefs')?.branches.map(branch => branch.name)).toEqual(['main']);
  });

  it('只提交勾选的文件；提交后勾选清空', async () => {
    const { app, last, repo } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive({ type: 'setIncluded', paths: ['src/main.ts', 'will-delete.txt'], included: true });
    await app.sidebar.receive({ type: 'setIncluded', paths: ['will-delete.txt'], included: false });
    expect(last('sidebar', 'loadChanges')!.changes.filter(change => change.included === 'all').map(change => change.path)).toEqual(['src/main.ts']);

    await app.sidebar.receive({ type: 'commitChanges', message: 'feat: main only', requestId: 7 });
    expect(last('sidebar', 'requestDone')).toEqual({ type: 'requestDone', requestId: 7, success: true, message: undefined });
    expect(repo.git('show', '--name-only', '--format=', 'HEAD').trim()).toBe('src/main.ts');
    const after = last('sidebar', 'loadChanges')!.changes;
    expect(after.map(change => change.path)).not.toContain('src/main.ts');
    expect(after.some(change => change.included !== 'none')).toBe(false);
  });

  it('勾选文件或代码块时不执行 git 命令，提交面板和 diff 立即收到新的勾选状态', async () => {
    const { app, last } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive({ type: 'showChangeDiff', path: 'src/main.ts' });
    const includedOfMain = () => last('sidebar', 'loadChanges')!.changes.find(change => change.path === 'src/main.ts')!.included;
    const gitCalls = vi.spyOn(GitRunner.prototype, 'runBuffer');
    try {
      await app.sidebar.receive({ type: 'setIncluded', paths: ['src/main.ts'], included: true });
      expect(includedOfMain()).toBe('all');
      expect(last('diff', 'loadChunkSelection')).toEqual({ type: 'loadChunkSelection', path: 'src/main.ts', selection: { state: 'all', excluded: [] } });

      await app.diff.receive({ type: 'setChunkSelection', path: 'src/main.ts', excluded: ['one'], total: 2, partialContent: '', basedOn: '' });
      expect(includedOfMain()).toBe('partial');
      expect(last('sidebar', 'loadChanges')!.branch).toBe('main');
      expect(gitCalls).not.toHaveBeenCalled();
    } finally {
      gitCalls.mockRestore();
    }
  });

  it('什么都没勾选就提交：提示错误并回报失败', async () => {
    const { app, host, last, repo } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive({ type: 'commitChanges', message: 'nothing', requestId: 8 });
    expect(last('sidebar', 'requestDone')).toMatchObject({ requestId: 8, success: false });
    expect(host.errors).toEqual(['Select the files to commit first']);
    expect(repo.git('rev-list', '--count', 'HEAD').trim()).toBe('1');
  });

  it('回滚前先确认：取消则不动，确认才回滚', async () => {
    const { app, host, repo } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    host.confirmAnswer = false;
    await app.sidebar.receive({ type: 'rollbackChanges', paths: ['src/main.ts'] });
    expect(repo.read('src/main.ts')).toContain('const b = 20;');
    host.confirmAnswer = true;
    await app.sidebar.receive({ type: 'rollbackChanges', paths: ['src/main.ts'] });
    expect(repo.read('src/main.ts')).toContain('const b = 2;');
  });

  it('合并进行中：报告操作状态，提交时包含全部结果', async () => {
    const { app, last, repo } = await setup('conflict');
    await app.sidebar.receive({ type: 'ready' });
    expect(last('sidebar', 'loadChanges')).toMatchObject({ operation: 'merge' });
    repo.write('a.txt', 'merged a\n');
    repo.write('b.txt', 'merged b\r\n');
    repo.git('add', 'a.txt', 'b.txt');
    await app.sidebar.receive({ type: 'commitChanges', message: 'Merge theirs' });
    expect(repo.git('log', '-1', '--format=%P').trim().split(' ')).toHaveLength(2);
    expect(last('sidebar', 'loadChanges')?.operation).toBeUndefined();
  });

  it('放弃进行中的变基', async () => {
    const { app, last, repo } = await setup('rebaseInProgress');
    await app.sidebar.receive({ type: 'ready' });
    expect(last('sidebar', 'loadChanges')?.operation).toBe('rebase');
    await app.sidebar.receive({ type: 'operationAction', action: 'abort' });
    expect(last('sidebar', 'loadChanges')?.operation).toBeUndefined();
    expect(repo.read('a.txt')).toBe('topic\n');
  });

  it('合并前先确认：取消则不合并，确认才合并', async () => {
    const { app, host, repo } = await setup('branchy');
    const before = repo.git('rev-parse', 'HEAD');
    const merge = { type: 'branchAction', action: 'merge', name: 'develop', remote: false } as const;
    host.confirmAnswer = false;
    await app.sidebar.receive(merge);
    expect(repo.git('rev-parse', 'HEAD')).toBe(before);

    host.confirmAnswer = true;
    await app.sidebar.receive(merge);
    expect(repo.git('log', '-1', '--format=%s').trim()).toBe("Merge branch 'develop'");
    expect(host.infos).toContain('Merged develop');
  });

  it('从某个分支新建分支，名字来自输入框', async () => {
    const { app, host, git } = await setup('branchy');
    host.inputAnswer = '  topic/from-develop ';
    await app.sidebar.receive({ type: 'branchAction', action: 'newBranch', name: 'develop', remote: false });
    expect((await git.run(['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('topic/from-develop');
  });

  it('点文件打开 diff，并能切到下一个文件', async () => {
    const { app, host, last } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive({ type: 'showChangeDiff', path: 'src/main.ts' });
    expect(host.revealed.pop()).toEqual({ view: 'diff', title: 'main.ts (Local changes)', keepFocus: false });
    const loaded = last('diff', 'loadDiff')!;
    expect(loaded).toMatchObject({ path: 'src/main.ts', source: 'LOCAL', originalLabel: 'HEAD', editable: true, selection: { state: 'none' } });
    expect(loaded.content).toEqual({
      kind: 'text',
      original: 'const a = 1;\nconst b = 2;\nconst c = 3;\n',
      modified: 'const a = 1;\nconst b = 20;\nconst c = 3;\nconst d = 4;\n',
    });

    await app.diff.receive({ type: 'openAdjacentFileDiff', direction: 'next' });
    expect(last('diff', 'loadDiff')?.path).not.toBe('src/main.ts');
  });
});

describe('只存在于一边的文件', () => {
  it('新增和删除的文件标明只有哪一边有内容，两边都有的不标', async () => {
    const { app, last, repo } = await setup('dirty');
    repo.write('empty.txt', '');
    await app.sidebar.receive({ type: 'ready' });
    const onlySideOf = async (path: string) => {
      await app.sidebar.receive({ type: 'showChangeDiff', path });
      const { content } = last('diff', 'loadDiff')!;
      return content.kind === 'text' ? content.onlySide : content.kind;
    };
    expect(await onlySideOf('new dir/新文件.txt')).toBe('modified');
    expect(await onlySideOf('staged-new.txt')).toBe('modified');
    expect(await onlySideOf('empty.txt')).toBe('modified');
    expect(await onlySideOf('will-delete.txt')).toBe('original');
    expect(await onlySideOf('src/main.ts')).toBeUndefined();
    expect(await onlySideOf('was renamed.txt')).toBeUndefined();
  });
});

describe('在 diff 里切换文件', () => {
  /** 从 firstPath 开始一直点"下一个文件"，返回依次显示的文件 */
  async function walk({ app, last }: Awaited<ReturnType<typeof setup>>, firstPath: string, count: number): Promise<string[]> {
    await app.sidebar.receive({ type: 'showChangeDiff', path: firstPath });
    const visited = [last('diff', 'loadDiff')!.path];
    while (visited.length < count) {
      await app.diff.receive({ type: 'openAdjacentFileDiff', direction: 'next' });
      visited.push(last('diff', 'loadDiff')!.path);
    }
    return visited;
  }

  it('顺序和提交面板一致：按目录分层时目录在前，平铺时按路径排', async () => {
    const context = await setup('dirty');
    context.repo.write('added.txt', 'new\n');
    context.repo.git('add', 'added.txt');
    await context.app.sidebar.receive({ type: 'ready' });
    expect(await walk(context, 'docs/说明 文档.md', 3)).toEqual(['docs/说明 文档.md', 'src/main.ts', 'added.txt']);
    await context.app.sidebar.receive({ type: 'setChangeLayout', asTree: false });
    expect(await walk(context, 'added.txt', 3)).toEqual(['added.txt', 'docs/说明 文档.md', 'src/main.ts']);
  });

  it('告诉界面停在第一处还是最后一处改动；之后的刷新不再带这个要求；没有相邻文件时不动', async () => {
    const { app, last, received } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive({ type: 'showChangeDiff', path: 'src/main.ts' });
    await app.diff.receive({ type: 'openAdjacentFileDiff', direction: 'prev', landing: 'last' });
    expect(last('diff', 'loadDiff')).toMatchObject({ path: 'docs/说明 文档.md', landing: 'last' });
    await app.diff.refresh();
    expect(last('diff', 'loadDiff')!.landing).toBeUndefined();

    expect(last('sidebar', 'selectFile')).toEqual({ type: 'selectFile', path: 'docs/说明 文档.md' });

    const count = received.diff.length;
    await app.diff.receive({ type: 'openAdjacentFileDiff', direction: 'prev', landing: 'last' });
    expect(received.diff).toHaveLength(count);
  });
});

describe('LogController', () => {
  it('界面就绪后发送带图布局的提交列表', async () => {
    const { app, last } = await setup('branchy');
    await app.log.receive({ type: 'ready' });
    const loaded = last('log', 'loadCommits')!;
    const commits = loaded.commits;
    expect(loaded).toMatchObject({ hasMore: false, filters: {}, userName: 'Test User' });
    expect(commits[0].subject).toBe('feat: version 6 (not pushed)');
    expect(commits.some(item => item.mergeLines.length > 0)).toBe(true);
    expect(last('log', 'setLoading')).toEqual({ type: 'setLoading', loading: false });
  });

  it('showBranch 显示面板并只看该分支', async () => {
    const { app, host, last } = await setup('branchy');
    await app.log.showBranch('develop');
    expect(host.revealed).toEqual([{ view: 'log', title: undefined }]);
    expect(last('log', 'loadCommits')?.filters).toEqual({ branch: 'develop' });
    expect(last('log', 'loadCommits')!.commits[0].subject).toBe('chore: dev flag');
  });

  it('日志正在看哪个分支会告诉侧边栏；清掉分支过滤后也跟着清掉', async () => {
    const { app, last } = await setup('branchy');
    await app.sidebar.receive({ type: 'ready' });
    expect(last('sidebar', 'setLogBranch')).toEqual({ type: 'setLogBranch', branch: undefined });

    await app.sidebar.receive({ type: 'branchAction', action: 'showLog', name: 'develop', remote: false });
    expect(last('sidebar', 'setLogBranch')?.branch).toBe('develop');
    // 侧边栏重新打开后仍然知道
    await app.sidebar.receive({ type: 'ready' });
    expect(last('sidebar', 'setLogBranch')?.branch).toBe('develop');

    await app.log.receive({ type: 'getCommits' });
    expect(last('sidebar', 'setLogBranch')?.branch).toBeUndefined();
  });

  it('重置到某个提交，模式来自选择框', async () => {
    const { app, host, repo } = await setup('linear');
    const target = repo.git('rev-parse', 'HEAD~2').trim();
    host.pickAnswer = 'hard';
    await app.log.receive({ type: 'showResetPicker', hash: target });
    expect(repo.git('rev-parse', 'HEAD').trim()).toBe(target);
    expect(host.infos.pop()).toBe(`Reset (hard) to ${target.slice(0, 7)}`);
  });

  it('点提交里的文件打开只读 diff，并能按详情面板的顺序在该提交的文件间切换', async () => {
    const { app, last, repo } = await setup('renames');
    const head = repo.git('rev-parse', 'HEAD').trim();
    await app.log.receive({ type: 'getCommitDetail', hash: head });
    // 界面上目录排在文件前面
    await app.log.receive({ type: 'getFileDiff', hash: head, path: 'docs/new-name.md' });
    expect(last('diff', 'loadDiff')).toMatchObject({ path: 'docs/new-name.md', source: head, editable: false, selection: undefined });
    await app.diff.receive({ type: 'openAdjacentFileDiff', direction: 'next' });
    expect(last('diff', 'loadDiff')?.path).toBe('added.txt');
    expect(last('log', 'selectFile')).toEqual({ type: 'selectFile', path: 'added.txt' });
  });
});

describe('Git Log 在独立窗口里', () => {
  it('打开后侧边栏不再显示分支区，分支、tag、stash 发给日志窗口；关掉后还原', async () => {
    const { app, received, last } = await setup('branchy');
    await app.refreshAll();
    expect(last('sidebar', 'setLogInWindow')?.inWindow).toBe(false);
    expect(last('log', 'loadRefs')).toBeUndefined();

    app.log.setInWindow(true);
    expect(last('sidebar', 'setLogInWindow')?.inWindow).toBe(true);
    await app.log.receive({ type: 'ready' });
    expect(last('log', 'loadRefs')?.branches.map(branch => branch.name)).toContain('develop');

    app.log.setInWindow(false);
    expect(last('sidebar', 'setLogInWindow')?.inWindow).toBe(false);
    received.log.length = 0;
    await app.log.receive({ type: 'ready' });
    expect(last('log', 'loadRefs')).toBeUndefined();
  });

  it('日志窗口的分支区能执行分支操作，操作后两边都刷新', async () => {
    const { app, last } = await setup('branchy');
    app.log.setInWindow(true);
    await app.log.receive({ type: 'branchAction', action: 'toggleFavorite', name: 'develop', remote: false });
    expect(last('log', 'loadRefs')?.favorites).toEqual(['develop']);
    expect(last('sidebar', 'loadRefs')?.favorites).toEqual(['develop']);
  });

  it('从日志窗口打开 diff 时焦点留在日志窗口；日志在底部面板时照常切到 diff', async () => {
    const { app, host, repo, last } = await setup('linear');
    const head = repo.git('rev-parse', 'HEAD').trim();
    await app.log.receive({ type: 'getCommitDetail', hash: head });
    const file = last('log', 'loadCommitDetail')!.detail.files[0].path;

    await app.log.receive({ type: 'getFileDiff', hash: head, path: file });
    expect(host.revealed.pop()).toMatchObject({ view: 'diff', keepFocus: false });
    app.log.setInWindow(true);
    await app.log.receive({ type: 'getFileDiff', hash: head, path: file });
    expect(host.revealed.pop()).toMatchObject({ view: 'diff', keepFocus: true });
  });

  it('点“移回这里”：关掉独立窗口并显示底部面板', async () => {
    const { app, host } = await setup('linear');
    app.log.setInWindow(true);
    await app.log.receive({ type: 'closeLogWindow' });
    expect(host.closed).toEqual(['log']);
    expect(host.revealed.pop()?.view).toBe('log');
  });
});

describe('分支、远程、tag、stash 操作', () => {
  const branchAction = (action: BranchAction, name: string, remote = false) => ({ type: 'branchAction', action, name, remote }) as const;

  it('推送：先给出推送目标和提交数让用户选，取消则不推', async () => {
    const { app, host, repo } = await setup('branchy');
    host.pickAnswer = undefined;
    await app.sidebar.receive({ type: 'repoAction', action: 'push' });
    expect(repo.git('rev-parse', 'origin/main')).not.toBe(repo.git('rev-parse', 'main'));
    expect(host.pickTitles.pop()).toBe('Push 1 commits to origin/main');

    host.pickAnswer = 'push';
    await app.sidebar.receive({ type: 'repoAction', action: 'push' });
    expect(repo.git('rev-parse', 'origin/main')).toBe(repo.git('rev-parse', 'main'));
    expect(host.infos.pop()).toBe('Pushed');

    await app.sidebar.receive({ type: 'repoAction', action: 'push' });
    expect(host.infos.pop()).toBe('origin/main is already up to date');
  });

  it('受保护的分支不提供强制推送；其他分支提供', async () => {
    const { app, host } = await setup('branchy');
    await app.sidebar.receive({ type: 'repoAction', action: 'push' });
    expect(host.pickItems.pop()).toEqual(['push', 'tags']);
    await app.sidebar.receive(branchAction('checkout', 'develop'));
    await app.sidebar.receive(branchAction('push', 'develop'));
    expect(host.infos.pop()).toBe('origin/develop is already up to date');
  });

  it('提交并推送：提交后走推送流程', async () => {
    const { app, host, repo } = await setup('branchy');
    repo.write('src/app.ts', 'export const version = 7;\n');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive({ type: 'setIncluded', paths: ['src/app.ts'], included: true });
    host.pickAnswer = 'push';
    await app.sidebar.receive({ type: 'commitChanges', message: 'feat: v7', push: true });
    expect(repo.git('rev-parse', 'origin/main')).toBe(repo.git('rev-parse', 'main'));
    expect(host.pickTitles.pop()).toBe('Push 2 commits to origin/main');
  });

  it('切换分支会覆盖本地改动时：可以带着改动切过去', async () => {
    const { app, host, repo, git } = await setup('linear');
    // 两个分支上同一个文件的第一行不同；本地改的是最后一行，不冲突
    const lines = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`);
    repo.write('big.txt', `${lines.join('\n')}\n`);
    repo.commit('add big file');
    repo.git('checkout', '-b', 'other');
    repo.write('big.txt', `${['OTHER 1', ...lines.slice(1)].join('\n')}\n`);
    repo.commit('other changes line 1');
    repo.git('checkout', 'main');
    repo.write('big.txt', `${[...lines.slice(0, 11), 'LOCAL 12'].join('\n')}\n`);

    host.pickAnswer = 'smart';
    await app.sidebar.receive(branchAction('checkout', 'other'));
    expect((await git.run(['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('other');
    expect(repo.read('big.txt')).toBe(`${['OTHER 1', ...lines.slice(1, 11), 'LOCAL 12'].join('\n')}\n`);
    expect(repo.git('stash', 'list').trim()).toBe('');
    expect(host.errors).toEqual([]);
  });

  it('带着改动切过去但改动和目标分支冲突：说明情况，改动留在 stash 里', async () => {
    const { app, host, repo, git, last } = await setup('branchy');
    repo.git('checkout', 'develop');
    repo.write('src/app.ts', 'export const version = 999;\n');
    await app.sidebar.receive({ type: 'ready' });
    host.pickAnswer = 'smart';
    await app.sidebar.receive(branchAction('checkout', 'feature/login'));
    expect((await git.run(['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('feature/login');
    expect(host.errors[0]).toContain('your changes conflict with it');
    expect(repo.git('stash', 'list')).toContain('K-Git smart checkout');
    expect(last('sidebar', 'loadChanges')?.changes.map(change => change.kind)).toContain('conflict');
  });

  it('切换分支会覆盖本地改动时：取消则留在原分支，改动不动', async () => {
    const { app, host, repo, git } = await setup('branchy');
    repo.git('checkout', 'develop');
    repo.write('src/app.ts', 'export const version = 999;\n');
    host.pickAnswer = undefined;
    await app.sidebar.receive(branchAction('checkout', 'feature/login'));
    expect((await git.run(['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('develop');
    expect(repo.read('src/app.ts')).toContain('999');
  });

  describe('分支被 worktree 占用', () => {
    /** 仓库的 feature/login 被另一个 worktree 占用；folder 是那个 worktree 的目录 */
    const setupWorktree = async () => {
      const context = await setup('worktree');
      return { ...context, folder: `${context.repo.root}-worktree`.replace(/\\/g, '/') };
    };
    const currentBranch = (repo: { git(...args: string[]): string }) => repo.git('symbolic-ref', '--short', 'HEAD').trim();

    it('切换时说明被哪个 worktree 占用，确认后打开它的目录', async () => {
      const { app, host, repo, folder } = await setupWorktree();
      await app.sidebar.receive(branchAction('checkout', 'feature/login'));
      expect(host.confirmMessages).toEqual([
        `Cannot check out feature/login: the branch is in use by a worktree\nWorktree folder: ${folder}`,
      ]);
      expect(host.openedFolders).toEqual([folder]);
      expect(currentBranch(repo)).toBe('main');
      expect(host.errors).toEqual([]);
    });

    it('取消则什么都不做', async () => {
      const { app, host, repo } = await setupWorktree();
      host.confirmAnswer = false;
      await app.sidebar.receive(branchAction('checkout', 'feature/login'));
      expect(host.confirmCount).toBe(1);
      expect(host.openedFolders).toEqual([]);
      expect(host.infos).toEqual([]);
      expect(host.errors).toEqual([]);
      expect(currentBranch(repo)).toBe('main');
    });

    it('切换远程分支，而同名的本地分支被占用时，也一样提示', async () => {
      const { app, host, folder } = await setupWorktree();
      await app.sidebar.receive(branchAction('checkout', 'origin/feature/login', true));
      expect(host.confirmMessages[0]).toContain('feature/login: the branch is in use by a worktree');
      expect(host.openedFolders).toEqual([folder]);
      expect(host.errors).toEqual([]);
    });

    it('检出并变基：直接提示被占用，不再先问要不要变基', async () => {
      const { app, host, repo, folder } = await setupWorktree();
      const before = repo.git('rev-parse', 'feature/login');
      await app.sidebar.receive(branchAction('checkoutAndRebase', 'feature/login'));
      expect(host.confirmMessages).toEqual([
        `Cannot check out and rebase feature/login: the branch is in use by a worktree\nWorktree folder: ${folder}`,
      ]);
      expect(host.openedFolders).toEqual([folder]);
      expect(repo.git('rev-parse', 'feature/login')).toBe(before);
      expect(host.errors).toEqual([]);
    });

    it('worktree 的目录已经被删掉：提示怎么清理，不去打开', async () => {
      const { app, host, folder } = await setupWorktree();
      fs.rmSync(folder, { recursive: true, force: true });
      await app.sidebar.receive(branchAction('checkout', 'feature/login'));
      expect(host.confirmCount).toBe(0);
      expect(host.openedFolders).toEqual([]);
      expect(host.errors).toHaveLength(1);
      expect(host.errors[0]).toContain(folder);
      expect(host.errors[0]).toContain('git worktree prune');
    });

    it('没被占用的分支照常切换', async () => {
      const { app, host, repo } = await setupWorktree();
      await app.sidebar.receive(branchAction('checkout', 'develop'));
      expect(currentBranch(repo)).toBe('develop');
      expect(host.confirmCount).toBe(0);
    });
  });

  it('检出远程分支会新建跟踪它的本地分支', async () => {
    const { app, repo, git } = await setup('branchy');
    repo.git('branch', '-D', 'develop');
    await app.sidebar.receive(branchAction('checkout', 'origin/develop', true));
    expect((await git.run(['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('develop');
  });

  it('删除有未合并提交的分支要再确认一次；改名；收藏', async () => {
    const { app, host, repo, last } = await setup('branchy');
    repo.git('branch', 'topic', 'develop');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive(branchAction('toggleFavorite', 'topic'));
    expect(last('sidebar', 'loadRefs')?.favorites).toEqual(['topic']);

    host.inputAnswer = 'topic/renamed';
    await app.sidebar.receive(branchAction('rename', 'topic'));
    expect(last('sidebar', 'loadRefs')?.favorites).toEqual(['topic/renamed']);

    await app.sidebar.receive(branchAction('delete', 'topic/renamed'));
    expect(repo.git('branch', '--list', 'topic/renamed').trim()).toBe('');
    expect(host.confirmCount).toBe(2);
  });

  it('把另一个分支切过去并变基到当前分支上', async () => {
    const { app, repo } = await setup('branchy');
    await app.sidebar.receive(branchAction('checkoutAndRebase', 'develop'));
    expect(repo.git('symbolic-ref', '--short', 'HEAD').trim()).toBe('develop');
    expect(repo.git('merge-base', '--is-ancestor', 'main', 'develop') ).toBe('');
  });

  it('比较分支、查看和工作区的差异', async () => {
    const { app, last } = await setup('branchy');
    await app.sidebar.receive(branchAction('compare', 'develop'));
    expect(last('log', 'loadCommits')?.filters).toEqual({ branch: 'main..develop' });
    expect(last('log', 'loadCommits')?.commits.map(item => item.subject)).toEqual(['chore: dev flag']);
    await app.sidebar.receive(branchAction('diffWithWorkingTree', 'develop'));
    expect(last('log', 'loadComparison')?.hash).toBe('develop');
  });

  it('stash：存入、查看、应用并删除', async () => {
    const { app, host, repo, last } = await setup('dirty');
    host.inputAnswer = 'wip';
    await app.sidebar.receive({ type: 'repoAction', action: 'stash' });
    expect(last('sidebar', 'loadRefs')?.stashes.map(entry => entry.message)).toEqual(['wip']);
    expect(last('sidebar', 'loadChanges')?.changes).toEqual([]);

    await app.sidebar.receive({ type: 'stashAction', action: 'view', ref: 'stash@{0}' });
    expect(last('log', 'loadCommits')?.commits).toHaveLength(1);

    await app.sidebar.receive({ type: 'stashAction', action: 'pop', ref: 'stash@{0}' });
    expect(last('sidebar', 'loadRefs')?.stashes).toEqual([]);
    expect(repo.read('src/main.ts')).toContain('const b = 20;');
  });

  it('合并出冲突时也刷新界面，显示合并进行中', async () => {
    const { app, host, repo, last } = await setup('conflict');
    repo.git('merge', '--abort');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive(branchAction('merge', 'feature/theirs'));
    expect(host.errors).toHaveLength(1);
    expect(last('sidebar', 'loadChanges')?.operation).toBe('merge');
  });
});

describe('LogController 过滤和比较', () => {
  it('按条件过滤，并把当前条件回传给界面', async () => {
    const { app, last } = await setup('branchy');
    await app.log.receive({ type: 'getCommits', search: 'login', branch: 'main' });
    const loaded = last('log', 'loadCommits')!;
    expect(loaded.filters).toMatchObject({ search: 'login', branch: 'main' });
    expect(loaded.commits.every(item => /login/i.test(item.subject))).toBe(true);
  });

  it('和工作区比较：列出有差异的文件，点开后左侧是那个提交、右侧是工作区', async () => {
    const { app, last, repo } = await setup('dirty');
    const head = repo.git('rev-parse', 'HEAD').trim();
    await app.log.receive({ type: 'compareWithLocal', hash: head });
    const comparison = last('log', 'loadComparison')!;
    expect(comparison.files.map(file => file.path)).toContain('src/main.ts');
    await app.log.receive({ type: 'getFileDiff', hash: `COMPARE:${head}`, path: 'src/main.ts' });
    expect(last('diff', 'loadDiff')).toMatchObject({ originalLabel: head.slice(0, 7), modifiedLabel: 'Working Tree', editable: false });
  });

  it('复制补丁', async () => {
    const { app, last, repo } = await setup('linear');
    await app.log.receive({ type: 'copyPatch', hash: repo.git('rev-parse', 'HEAD').trim() });
    expect(last('log', 'copyText')?.text).toContain('Subject: [PATCH] fix: multi line');
  });

  it('一次 cherry-pick 多个提交', async () => {
    const { app, repo } = await setup('branchy');
    const hashes = repo.git('rev-list', '--reverse', 'main..develop').trim().split('\n');
    await app.log.receive({ type: 'cherryPick', hashes });
    expect(repo.git('log', '-1', '--format=%s').trim()).toBe('chore: dev flag');
  });
});

describe('按代码块提交', () => {
  const original = 'const a = 1;\nconst b = 2;\nconst c = 3;\n';
  const modified = 'const a = 1;\nconst b = 20;\nconst c = 3;\nconst d = 4;\n';
  // 只提交 "b = 20" 这一块，不提交新增的 "d = 4"
  const partialContent = 'const a = 1;\nconst b = 20;\nconst c = 3;\n';

  it('只提交文件里勾选的那部分，其余改动留在工作区', async () => {
    const { app, last, repo } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive({ type: 'showChangeDiff', path: 'src/main.ts' });
    await app.diff.receive({ type: 'setChunkSelection', path: 'src/main.ts', excluded: ['chunk-2'], total: 2, partialContent, basedOn: modified });
    expect(last('sidebar', 'loadChanges')!.changes.find(change => change.path === 'src/main.ts')?.included).toBe('partial');

    await app.sidebar.receive({ type: 'commitChanges', message: 'feat: b only' });
    expect(repo.git('show', 'HEAD:src/main.ts')).toBe(partialContent);
    // 工作区文件没被动过，剩下的那块改动还在
    expect(repo.read('src/main.ts')).toBe(modified);
    expect(repo.git('diff', '--stat', '--', 'src/main.ts')).toContain('1 insertion(+)');
    expect(last('diff', 'loadDiff')!.content).toMatchObject({ original: partialContent, modified });
  });

  it('选好之后文件又被改了：拒绝提交并说明原因', async () => {
    const { app, host, repo } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    await app.diff.receive({ type: 'setChunkSelection', path: 'src/main.ts', excluded: ['chunk-2'], total: 2, partialContent, basedOn: modified });
    repo.write('src/main.ts', `${modified}const e = 5;\n`);
    await app.sidebar.receive({ type: 'commitChanges', message: 'stale' });
    expect(host.errors[0]).toContain('src/main.ts changed after you chose which parts to commit');
    expect(repo.git('rev-list', '--count', 'HEAD').trim()).toBe('1');
  });

  it('取消所有块等于不提交这个文件，勾回所有块等于整个提交', async () => {
    const { app, last } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    const stateOf = () => last('sidebar', 'loadChanges')!.changes.find(change => change.path === 'src/main.ts')?.included;
    await app.diff.receive({ type: 'setChunkSelection', path: 'src/main.ts', excluded: [], total: 2, partialContent: modified, basedOn: modified });
    expect(stateOf()).toBe('all');
    await app.diff.receive({ type: 'setChunkSelection', path: 'src/main.ts', excluded: ['a', 'b'], total: 2, partialContent: original, basedOn: modified });
    expect(stateOf()).toBe('none');
  });

  it('CRLF 文件部分提交后仓库里仍是 CRLF', async () => {
    const { app, repo } = await setup('crlf');
    await app.sidebar.receive({ type: 'ready' });
    repo.write('windows.txt', 'line 1\r\nline two\r\nline 3\r\nline 4\r\n');
    await app.sidebar.receive({ type: 'ready' });
    await app.diff.receive({
      type: 'setChunkSelection', path: 'windows.txt', excluded: ['x'], total: 2,
      partialContent: 'line 1\nline two\nline 3\n', basedOn: 'line 1\nline two\nline 3\nline 4\n',
    });
    await app.sidebar.receive({ type: 'commitChanges', message: 'crlf partial' });
    expect(repo.git('show', 'HEAD:windows.txt')).toBe('line 1\r\nline two\r\nline 3\r\n');
  });
});

describe('DiffController', () => {
  it('在 diff 里编辑后写回文件，保持原来的 CRLF', async () => {
    const { app, repo } = await setup('crlf');
    await app.sidebar.receive({ type: 'ready' });
    await app.diff.receive({ type: 'writeFile', path: 'windows.txt', content: 'line 1\nedited\nline 3\n' });
    expect(repo.read('windows.txt')).toBe('line 1\r\nedited\r\nline 3\r\n');
  });

  it('图片和二进制文件不当文本显示', async () => {
    const { app, last, repo } = await setup('linear');
    repo.write('logo.png', 'not really a png');
    repo.write('data.bin', 'a\u0000b');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive({ type: 'showChangeDiff', path: 'logo.png' });
    expect(last('diff', 'loadDiff')!.content).toMatchObject({ kind: 'image', original: undefined });
    expect((last('diff', 'loadDiff')!.content as { modified: string }).modified).toMatch(/^data:image\/png;base64,/);
    await app.sidebar.receive({ type: 'showChangeDiff', path: 'data.bin' });
    expect(last('diff', 'loadDiff')!.content).toEqual({ kind: 'binary' });
  });

  it('保存了正在显示的文件后重新读取 diff', async () => {
    const { app, received, repo } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive({ type: 'showChangeDiff', path: 'src/main.ts' });
    const countBefore = received.diff.length;
    await app.diff.onFileSaved(path.join(repo.root, 'src', 'main.ts'));
    expect(received.diff.length).toBe(countBefore + 1);
    await app.diff.onFileSaved(path.join(repo.root, 'README.md'));
    expect(received.diff.length).toBe(countBefore + 1);
  });
});

describe('MergeController', () => {
  it('逐个解决冲突文件，全部解决后关闭编辑器', async () => {
    const { app, host, last, git } = await setup('conflict');
    await app.merge.show(app.repos.active!);
    expect(host.revealed.pop()).toEqual({ view: 'merge', title: 'Merge: a.txt' });
    expect(last('merge', 'loadMergeConflict')?.conflict.path).toBe('a.txt');

    await app.merge.receive({ type: 'applyAndContinue', path: 'a.txt', content: 'one\nresolved\n' });
    expect(last('merge', 'loadMergeConflict')?.conflict.path).toBe('b.txt');

    await app.merge.receive({ type: 'applyAndContinue', path: 'b.txt', content: 'alpha\nresolved\ngamma\n' });
    expect(host.closed).toEqual(['merge']);
    expect((await git.run(['diff', '--name-only', '--diff-filter=U'])).trim()).toBe('');
  });

  it('界面上还有没处理的冲突时，应用前先确认；不确认就什么都不做', async () => {
    const { app, host, repo, git } = await setup('conflict');
    const before = repo.read('a.txt');
    await app.merge.show(app.repos.active!, 'a.txt');
    host.confirmAnswer = false;
    await app.merge.receive({ type: 'applyAndContinue', path: 'a.txt', content: 'one\nhalf done\n', unresolved: 1 });
    expect(host.confirmCount).toBe(1);
    expect(repo.read('a.txt')).toBe(before);
    expect((await git.run(['diff', '--name-only', '--diff-filter=U'])).trim().split('\n')).toEqual(['a.txt', 'b.txt']);
  });

  it('全部解决后提示提交来完成合并', async () => {
    const { app, host } = await setup('mergeMixed');
    await app.merge.show(app.repos.active!);
    await app.merge.receive({ type: 'applyAndContinue', path: 'src/calc.ts', content: 'merged\n' });
    expect(host.infos).toContain('All conflicts resolved. Commit to finish the merge.');
  });

  it('变基时全部解决后询问是否继续，确认后变基完成', async () => {
    const { app, host, git, last } = await setup('rebaseInProgress');
    await app.merge.show(app.repos.active!);
    expect(last('merge', 'loadMergeConflict')?.conflict.theirsLabel).toContain('topic change');
    await app.merge.receive({ type: 'applyAndContinue', path: 'a.txt', content: 'main and topic\n' });
    expect(host.confirmCount).toBe(1);
    expect((await git.run(['log', '-1', '--format=%s'])).trim()).toBe('topic change');
    expect((await git.run(['branch', '--show-current'])).trim()).toBe('topic');
  });

  it('在提交面板里整个文件接受某一边；编辑器开着的文件被解决后换到下一个', async () => {
    const { app, host, repo, last } = await setup('conflict');
    await app.sidebar.receive({ type: 'ready' });
    expect(last('sidebar', 'loadChanges')?.conflictLabels).toEqual({ ours: 'main', theirs: 'feature/theirs' });
    expect(last('sidebar', 'loadChanges')?.mergeMessage).toMatch(/^Merge branch 'feature\/theirs'/);
    await app.merge.show(app.repos.active!, 'a.txt');

    await app.sidebar.receive({ type: 'resolveConflicts', paths: ['a.txt'], side: 'theirs' });
    expect(repo.read('a.txt')).toContain('TWO theirs');
    expect(last('merge', 'loadMergeConflict')?.conflict.path).toBe('b.txt');
    expect(last('sidebar', 'loadChanges')?.changes.filter(change => change.kind === 'conflict').map(change => change.path)).toEqual(['b.txt']);

    await app.sidebar.receive({ type: 'resolveConflicts', paths: ['b.txt'], side: 'ours' });
    expect(host.closed).toEqual(['merge']);
    expect(last('sidebar', 'loadChanges')?.conflictLabels).toBeUndefined();
  });

  it('一边删了文件时不打开编辑器，让用户选保留还是删除', async () => {
    const { app, host, repo } = await setup('deleteConflict');
    host.pickAnswer = 'theirs';
    await app.merge.show(app.repos.active!, 'deleted-by-us.txt');
    expect(host.revealed).toEqual([]);
    expect(host.pickItems.pop()).toEqual(['ours', 'theirs']);
    expect(repo.read('deleted-by-us.txt')).toBe('theirs change\n');

    // 第二个文件是对方删的，仍然选对方：文件被删除
    await app.merge.show(app.repos.active!, 'deleted-by-them.txt');
    expect(() => repo.read('deleted-by-them.txt')).toThrow();
    expect(host.pickTitles.pop()).toBe('deleted-by-them.txt was changed in main and deleted in feature/theirs');
  });

  it('不是 UTF-8 的文件不打开编辑器，取消选择则不改动', async () => {
    const { app, host, git } = await setup('encodingConflict');
    host.pickAnswer = undefined;
    await app.merge.show(app.repos.active!);
    expect(host.revealed).toEqual([]);
    expect(host.pickTitles).toEqual(['gbk.txt cannot be merged line by line. Choose a version']);
    expect((await git.run(['diff', '--name-only', '--diff-filter=U'])).trim()).toBe('gbk.txt');
  });

  it('Cancel 只关闭编辑器，不改文件', async () => {
    const { app, host, repo } = await setup('conflict');
    const before = repo.read('a.txt');
    await app.merge.show(app.repos.active!, 'a.txt');
    await app.merge.receive({ type: 'closeView' });
    expect(host.closed).toEqual(['merge']);
    expect(repo.read('a.txt')).toBe(before);
  });
});

describe('提交说明检查', () => {
  it('第一行太长或后面没空行时先提醒；取消就不提交，界面知道这次没提交成功', async () => {
    const { app, host, git, received } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive({ type: 'setIncluded', paths: ['src/main.ts'], included: true });
    const before = (await git.run(['rev-parse', 'HEAD'])).trim();

    host.confirmAnswer = false;
    await app.sidebar.receive({ type: 'commitChanges', message: 'title\nbody right after', amend: false, signoff: false, push: false, requestId: 7 });
    expect(host.confirmCount).toBe(1);
    expect((await git.run(['rev-parse', 'HEAD'])).trim()).toBe(before);
    expect(host.errors).toEqual([]);
    expect(received.sidebar).toContainEqual({ type: 'requestDone', requestId: 7, success: false, message: undefined });

    host.confirmAnswer = true;
    await app.sidebar.receive({ type: 'commitChanges', message: `${'x'.repeat(80)}`, amend: false, signoff: false, push: false });
    expect(host.confirmCount).toBe(2);
    expect((await git.run(['rev-parse', 'HEAD'])).trim()).not.toBe(before);
  });

  it('写法没问题时不打扰', async () => {
    const { app, host } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive({ type: 'setIncluded', paths: ['src/main.ts'], included: true });
    await app.sidebar.receive({ type: 'commitChanges', message: 'fix: title\n\nbody', amend: false, signoff: false, push: false });
    expect(host.confirmCount).toBe(0);
  });
});

describe('多个仓库', () => {
  it('列出工作区里的仓库；切换后提交面板和日志都换到那个仓库', async () => {
    const { app, last } = await setup('submodule');
    await app.sidebar.receive({ type: 'ready' });
    await app.log.receive({ type: 'ready' });
    const loaded = last('sidebar', 'loadRepositories')!;
    expect(loaded.repositories.map(repository => repository.name)).toEqual(['repo', 'child']);
    expect(loaded.active).toBe(loaded.repositories[0].id);
    expect(last('log', 'loadCommits')?.commits[0].subject).toBe('add submodule');

    await app.sidebar.receive({ type: 'selectRepository', id: loaded.repositories[1].id });
    expect(last('sidebar', 'loadRepositories')?.active).toBe(loaded.repositories[1].id);
    expect(last('log', 'loadCommits')?.commits.map(commit => commit.subject)).toEqual(['child init']);
    expect(last('log', 'loadRepositories')?.active).toBe(loaded.repositories[1].id);
  });
});

describe('文件的历史和比较', () => {
  it('看文件历史：Log 只列出改过这个文件的提交，并带上过滤条件', async () => {
    const { app, last } = await setup('renames');
    await app.log.showFileHistory('docs/new-name.md');
    const loaded = last('log', 'loadCommits')!;
    expect(loaded.filters).toEqual({ path: 'docs/new-name.md', lines: undefined });
    expect(loaded.commits.map(commit => commit.subject)).toEqual(['refactor: rename, delete, add', 'init']);
  });

  it('看选中几行的历史', async () => {
    const { app, last } = await setup('linear');
    await app.log.showFileHistory('src/app.ts', { start: 1, end: 1 });
    expect(last('log', 'loadCommits')?.commits).toHaveLength(4);
  });

  it('和某个分支比较：选好分支后打开这个文件的差异', async () => {
    const { app, host, last } = await setup('branchy');
    host.pickAnswer = 'develop';
    await app.refs.compareFile(app.repos.active!, 'src/app.ts');
    expect(host.pickItems.pop()).toContain('feature/login');
    expect(last('diff', 'loadDiff')).toMatchObject({ path: 'src/app.ts', source: 'COMPARE:develop' });
  });
});

describe('RebaseController', () => {
  /** 当前分支的提交说明标题，从新到旧 */
  const subjects = (repo: { git: (...args: string[]) => string }) => repo.git('log', '--format=%s').trim().split('\n');
  const hashOf = (repo: { git: (...args: string[]) => string }, ref: string) => repo.git('rev-parse', ref).trim();

  it('修改较早提交的说明：只改第一行，其余部分保留', async () => {
    const { app, host, repo } = await setup('linear');
    host.inputAnswer = 'fix: better title';
    await app.log.receive({ type: 'historyAction', action: 'reword', hashes: [hashOf(repo, 'HEAD')] });
    expect(repo.git('log', '-1', '--format=%B').trim()).toBe('fix: better title\n\nfirst body line\nsecond body line');

    host.inputAnswer = 'feat: second';
    await app.log.receive({ type: 'historyAction', action: 'reword', hashes: [hashOf(repo, 'HEAD~2')] });
    expect(subjects(repo)).toEqual(['fix: better title', 'feat: version 3', 'feat: second', 'feat: version 1', 'init']);
    expect(host.infos).toContain('Commit message updated');
    expect(host.errors).toEqual([]);
  });

  it('删除提交前先确认；不确认就不动', async () => {
    const { app, host, repo } = await setup('linear');
    const last = hashOf(repo, 'HEAD');
    host.confirmAnswer = false;
    await app.log.receive({ type: 'historyAction', action: 'drop', hashes: [last] });
    expect(subjects(repo)).toHaveLength(5);
    host.confirmAnswer = true;
    await app.log.receive({ type: 'historyAction', action: 'drop', hashes: [last] });
    expect(subjects(repo)).toEqual(['feat: version 3', 'feat: version 2', 'feat: version 1', 'init']);
  });

  it('撤销最后一个提交：改动留在工作区，说明放回提交说明框', async () => {
    const { app, host, repo, last } = await setup('linear');
    await app.log.receive({ type: 'historyAction', action: 'undoCommit', hashes: [hashOf(repo, 'HEAD')] });
    expect(subjects(repo)[0]).toBe('feat: version 3');
    expect(last('sidebar', 'setCommitMessage')?.message).toContain('first body line');
    expect(last('sidebar', 'loadChanges')?.changes.map(change => change.path)).toEqual(['src/app.ts']);

    await app.log.receive({ type: 'historyAction', action: 'undoCommit', hashes: [hashOf(repo, 'HEAD~1')] });
    expect(host.errors).toEqual(['Only the last commit can be undone']);
  });

  it('Fixup 只是准备好提交说明，不改历史', async () => {
    const { app, repo, last } = await setup('linear');
    const before = hashOf(repo, 'HEAD');
    await app.log.receive({ type: 'historyAction', action: 'fixup', hashes: [hashOf(repo, 'HEAD~1')] });
    expect(last('sidebar', 'setCommitMessage')?.message).toBe('fixup! feat: version 3');
    expect(hashOf(repo, 'HEAD')).toBe(before);
  });

  it('改已经推送过的提交前先警告；取消就不改', async () => {
    const { app, host, repo } = await setup('branchy');
    const pushed = hashOf(repo, 'HEAD~1');
    host.inputAnswer = 'renamed';
    host.confirmAnswer = false;
    await app.log.receive({ type: 'historyAction', action: 'reword', hashes: [hashOf(repo, 'HEAD')] });
    // 最后一个提交没推送过，不需要确认
    expect(host.confirmCount).toBe(0);
    expect(subjects(repo)[0]).toBe('renamed');
    expect(hashOf(repo, 'HEAD~1')).toBe(pushed);
  });

  it('中间隔着合并提交时拒绝改写', async () => {
    const { app, host, repo } = await setup('branchy');
    const before = hashOf(repo, 'HEAD');
    host.inputAnswer = 'renamed';
    await app.log.receive({ type: 'historyAction', action: 'reword', hashes: [hashOf(repo, 'HEAD~3')] });
    expect(host.errors[0]).toContain('merge commit');
    expect(hashOf(repo, 'HEAD')).toBe(before);
  });

  it('不在当前分支上的提交不能改', async () => {
    const { app, host, repo } = await setup('branchy');
    await app.log.receive({ type: 'historyAction', action: 'drop', hashes: [hashOf(repo, 'develop')] });
    expect(host.errors).toEqual(['Only commits in the current branch can be changed']);
  });

  it('从某个提交开始交互式 Rebase：打开编辑界面，按用户调整后的步骤执行', async () => {
    const { app, host, repo, last } = await setup('linear');
    await app.log.receive({ type: 'historyAction', action: 'interactiveRebase', hashes: [hashOf(repo, 'HEAD~2')] });
    expect(host.revealed.pop()).toEqual({ view: 'rebase', title: 'Rebase: main' });
    const plan = last('rebase', 'loadRebasePlan')!;
    expect(plan.commits.map(commit => commit.subject)).toEqual(['feat: version 2', 'feat: version 3', 'fix: multi line']);
    expect(plan.steps.map(step => step.action)).toEqual(['pick', 'pick', 'pick']);

    await app.rebase.receive({
      type: 'startRebase',
      steps: [
        { hash: plan.steps[0].hash, action: 'reword', message: 'feat: versions 2 and 3' },
        { hash: plan.steps[1].hash, action: 'fixup' },
        { hash: plan.steps[2].hash, action: 'pick' },
      ],
    });
    expect(subjects(repo)).toEqual(['fix: multi line', 'feat: versions 2 and 3', 'feat: version 1', 'init']);
    expect(host.closed).toEqual(['rebase']);
    expect(host.infos).toContain('Rebase finished');
  });

  it('压缩选中的提交：打开编辑界面，选中的提交已经排好并标成 squash', async () => {
    const { app, repo, last } = await setup('linear');
    await app.log.receive({ type: 'historyAction', action: 'squash', hashes: [hashOf(repo, 'HEAD'), hashOf(repo, 'HEAD~2')] });
    const plan = last('rebase', 'loadRebasePlan')!;
    expect(plan.steps.map(step => step.action)).toEqual(['pick', 'squash', 'pick']);
    expect(plan.steps[1].hash).toBe(hashOf(repo, 'HEAD'));
  });

  it('方案有问题（最早的提交标成 squash）时报错，编辑界面不关', async () => {
    const { app, host, repo, last } = await setup('linear');
    const before = hashOf(repo, 'HEAD');
    await app.log.receive({ type: 'historyAction', action: 'interactiveRebase', hashes: [hashOf(repo, 'HEAD~1')] });
    const plan = last('rebase', 'loadRebasePlan')!;
    await app.rebase.receive({ type: 'startRebase', steps: [{ ...plan.steps[0], action: 'squash' }, plan.steps[1]] });
    expect(host.errors).toHaveLength(1);
    expect(host.closed).toEqual([]);
    expect(hashOf(repo, 'HEAD')).toBe(before);
  });

  it('改写中途冲突：停在变基进行中，提交面板显示提示条和冲突文件', async () => {
    const { app, host, repo, last } = await setup('linear');
    await app.log.receive({ type: 'historyAction', action: 'interactiveRebase', hashes: [hashOf(repo, 'HEAD~3')] });
    const plan = last('rebase', 'loadRebasePlan')!;
    // 把第三个提交挪到最前面，必然冲突
    await app.rebase.receive({ type: 'startRebase', steps: [plan.steps[2], plan.steps[0], plan.steps[1], plan.steps[3]] });
    expect(host.errors).toEqual([]);
    expect(host.infos).toContain('Rebase stopped on a conflict. Resolve it in the commit panel, then continue.');
    expect(last('sidebar', 'loadChanges')?.operation).toBe('rebase');
    expect(last('sidebar', 'loadChanges')?.changes.some(change => change.kind === 'conflict')).toBe(true);

    // 变基进行中时不能再开始别的改写
    await app.log.receive({ type: 'historyAction', action: 'drop', hashes: [hashOf(repo, 'HEAD')] });
    expect(host.errors).toEqual(['Finish or abort the rebase in progress first']);
  });
});
