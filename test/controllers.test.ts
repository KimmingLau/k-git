import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { ScenarioName } from '../scripts/fixtures/build';
import { App } from '../src/controllers/App';
import { Host, InputOptions, PickItem, ViewName } from '../src/controllers/host';
import { RepositoryManager } from '../src/git/RepositoryManager';
import { ExtensionMessage } from '../src/git/types';
import { useScenario } from './helpers';

/** 测试用的宿主环境：记录所有提示和界面操作，对话框按预先设定的答案回答 */
class FakeHost implements Host {
  infos: string[] = [];
  errors: string[] = [];
  revealed: Array<{ view: ViewName; title?: string }> = [];
  closed: ViewName[] = [];
  opened: Array<{ path: string; line?: number }> = [];
  confirmAnswer = true;
  inputAnswer: string | undefined;
  pickAnswer: string | undefined;

  info(message: string) { this.infos.push(message); }
  error(message: string) { this.errors.push(message); }
  async confirm() { return this.confirmAnswer; }
  async input(_options: InputOptions) { return this.inputAnswer; }
  async pick<T extends string>(_title: string, _items: PickItem<T>[]) { return this.pickAnswer as T | undefined; }
  withProgress<T>(_title: string, task: () => Promise<T>) { return task(); }
  async openFile(filePath: string, line?: number) { this.opened.push({ path: filePath, line }); }
  setting<T>(_key: string, fallback: T) { return fallback; }
  async revealView(view: ViewName, title?: string) { this.revealed.push({ view, title }); }
  closeView(view: ViewName) { this.closed.push(view); }
}

/** 建一个场景仓库并把四个控制器都接上，返回各界面收到的消息 */
async function setup(name: ScenarioName) {
  const { repo, git } = useScenario(name);
  const repos = new RepositoryManager();
  await repos.discover([repo.root]);
  const host = new FakeHost();
  const app = new App(repos, host);
  const received = { sidebar: [] as ExtensionMessage[], log: [] as ExtensionMessage[], diff: [] as ExtensionMessage[], merge: [] as ExtensionMessage[] };
  app.sidebar.connect(message => received.sidebar.push(message));
  app.log.connect(message => received.log.push(message));
  app.diff.connect(message => received.diff.push(message));
  app.merge.connect(message => received.merge.push(message));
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
    const repos = new RepositoryManager();
    await repos.discover([path.parse(process.cwd()).root]);
    expect(repos.active).toBeUndefined();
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
    expect(last('sidebar', 'loadBranches')?.branches.map(branch => branch.name)).toEqual(['main']);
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
    host.confirmAnswer = false;
    await app.sidebar.receive({ type: 'merge', branch: 'develop' });
    expect(repo.git('rev-parse', 'HEAD')).toBe(before);

    host.confirmAnswer = true;
    await app.sidebar.receive({ type: 'merge', branch: 'develop' });
    expect(repo.git('log', '-1', '--format=%s').trim()).toBe("Merge branch 'develop'");
    expect(host.infos).toContain('Merged develop');
  });

  it('从某个分支新建分支，名字来自输入框', async () => {
    const { app, host, git } = await setup('branchy');
    host.inputAnswer = '  topic/from-develop ';
    await app.sidebar.receive({ type: 'showCreateBranchInputFrom', from: 'develop' });
    expect((await git.run(['symbolic-ref', '--short', 'HEAD'])).trim()).toBe('topic/from-develop');
  });

  it('点文件打开 diff，并能切到下一个文件', async () => {
    const { app, host, last } = await setup('dirty');
    await app.sidebar.receive({ type: 'ready' });
    await app.sidebar.receive({ type: 'showChangeDiff', path: 'src/main.ts' });
    expect(host.revealed.pop()).toEqual({ view: 'diff', title: 'main.ts (Local changes)' });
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

  it('重置到某个提交，模式来自选择框', async () => {
    const { app, host, repo } = await setup('linear');
    const target = repo.git('rev-parse', 'HEAD~2').trim();
    host.pickAnswer = 'hard';
    await app.log.receive({ type: 'showResetPicker', hash: target });
    expect(repo.git('rev-parse', 'HEAD').trim()).toBe(target);
    expect(host.infos.pop()).toBe(`Reset (hard) to ${target.slice(0, 7)}`);
  });

  it('点提交里的文件打开只读 diff，并能在该提交的文件间切换', async () => {
    const { app, last, repo } = await setup('renames');
    const head = repo.git('rev-parse', 'HEAD').trim();
    await app.log.receive({ type: 'getCommitDetail', hash: head });
    const files = last('log', 'loadCommitDetail')!.detail.files.map(file => file.path);
    await app.log.receive({ type: 'getFileDiff', hash: head, path: files[0] });
    expect(last('diff', 'loadDiff')).toMatchObject({ path: files[0], source: head, editable: false, selection: undefined });
    await app.diff.receive({ type: 'openAdjacentFileDiff', direction: 'next' });
    expect(last('diff', 'loadDiff')?.path).toBe(files[1]);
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

  it('Cancel 只关闭编辑器，不改文件', async () => {
    const { app, host, repo } = await setup('conflict');
    const before = repo.read('a.txt');
    await app.merge.show(app.repos.active!, 'a.txt');
    await app.merge.receive({ type: 'closeView' });
    expect(host.closed).toEqual(['merge']);
    expect(repo.read('a.txt')).toBe(before);
  });
});
