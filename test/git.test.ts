import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import * as branches from '../src/git/branches';
import * as commit from '../src/git/commit';
import { GitError } from '../src/git/GitRunner';
import { GraphLayout } from '../src/git/GraphLayout';
import * as log from '../src/git/log';
import * as merge from '../src/git/merge';
import * as remote from '../src/git/remote';
import * as status from '../src/git/status';
import { sharedScenario, useScenario } from './helpers';

const COLORS = ['c0', 'c1', 'c2'];

describe('GitRunner', () => {
  it('命令失败时抛出带 git 报错内容的 GitError', async () => {
    const { git } = sharedScenario('linear');
    await expect(git.run(['checkout', 'no-such-branch', '--'])).rejects.toBeInstanceOf(GitError);
    await expect(git.run(['checkout', 'no-such-branch', '--'])).rejects.toThrow(/no-such-branch/);
  });

  it('写操作按顺序排队执行', async () => {
    const { git } = sharedScenario('linear');
    const order: number[] = [];
    await Promise.all([1, 2, 3].map(step => git.write(async () => {
      await new Promise(resolve => setTimeout(resolve, 30 - step * 10));
      order.push(step);
    })));
    expect(order).toEqual([1, 2, 3]);
  });
});

describe('status', () => {
  it('正确解析中文名、带空格的路径、重命名和未跟踪文件', async () => {
    const { git } = useScenario('dirty');
    const files = await status.getStatus(git);
    const byPath = new Map(files.map(file => [file.path, file]));

    expect(byPath.get('docs/说明 文档.md')).toMatchObject({ index: ' ', working: 'M', staged: false, unstaged: true });
    expect(byPath.get('src/main.ts')).toMatchObject({ working: 'M' });
    expect(byPath.get('was renamed.txt')).toMatchObject({ index: 'R', oldPath: 'will rename.txt', staged: true });
    expect(byPath.get('will-delete.txt')).toMatchObject({ working: 'D' });
    expect(byPath.get('new dir/新文件.txt')).toMatchObject({ index: '?', working: '?' });
    expect(byPath.get('staged-new.txt')).toMatchObject({ index: 'A', staged: true });
    // 重命名的原路径不能被当成一条单独的记录
    expect(byPath.has('will rename.txt')).toBe(false);
    expect(files).toHaveLength(6);
  });

  it('合并冲突的文件标记为 conflict', async () => {
    const { git } = useScenario('conflict');
    const files = await status.getStatus(git);
    expect(files.filter(file => file.conflict).map(file => file.path).sort()).toEqual(['a.txt', 'b.txt']);
    expect(await status.getConflictedFiles(git)).toEqual(['a.txt', 'b.txt']);
  });

  it('空仓库不报错', async () => {
    const { git } = sharedScenario('empty');
    expect(await status.getStatus(git)).toEqual([]);
  });
});

describe('log', () => {
  const options = { maxCount: 100, allBranches: true };

  it('空仓库返回空列表', async () => {
    const { git } = sharedScenario('empty');
    expect(await log.getLog(git, options)).toEqual([]);
  });

  it('读取所有分支的提交，带父提交和引用', async () => {
    const { git, repo } = sharedScenario('branchy');
    const commits = await log.getLog(git, options);
    const head = repo.git('rev-parse', 'HEAD').trim();

    expect(commits[0].hash).toBe(head);
    expect(commits[0].isHead).toBe(true);
    expect(commits[0].refs).toContain('HEAD -> main');
    expect(commits.map(item => item.subject)).toContain('chore: dev flag');
    const mergeCommit = commits.find(item => item.subject.startsWith('Merge branch'));
    expect(mergeCommit?.parents).toHaveLength(2);
    expect(mergeCommit?.refs).toContain('tag: v1.0.0');
    const root = commits.find(item => item.subject === 'init');
    expect(root?.parents).toEqual([]);
  });

  it('可以按分支、作者、提交说明过滤', async () => {
    const { git } = sharedScenario('branchy');
    const onDevelop = await log.getLog(git, { ...options, branch: 'develop' });
    expect(onDevelop[0].subject).toBe('chore: dev flag');
    expect(onDevelop.map(item => item.subject)).not.toContain('feat: version 6 (not pushed)');

    const byMessage = await log.getLog(git, { ...options, search: 'LOGIN' });
    expect(byMessage.map(item => item.subject).sort()).toEqual([
      'feat: login', 'feat: login returns true', "Merge branch 'feature/login'",
    ].sort());

    expect(await log.getLog(git, { ...options, author: 'nobody' })).toEqual([]);
  });

  it('搜索词是提交 hash 时定位到那个提交', async () => {
    const { git, repo } = sharedScenario('branchy');
    const target = repo.git('rev-parse', 'develop').trim();
    const found = await log.getLog(git, { ...options, search: target.slice(0, 8) });
    expect(found.map(item => item.hash)).toEqual([target]);
  });

  it('提交说明有多行时，详情里的作者、父提交、正文都正确', async () => {
    const { git, repo } = sharedScenario('linear');
    const head = repo.git('rev-parse', 'HEAD').trim();
    const detail = await log.getCommitDetail(git, head);
    expect(detail.subject).toBe('fix: multi line');
    expect(detail.body).toBe('first body line\nsecond body line');
    expect(detail.author).toBe('Test User');
    expect(detail.authorEmail).toBe('test@example.com');
    expect(detail.parents).toHaveLength(1);
    expect(detail.files).toEqual([
      { path: 'src/app.ts', oldPath: undefined, status: 'modified', insertions: 1, deletions: 1 },
    ]);
    expect(detail.stats).toEqual({ files: 1, insertions: 1, deletions: 1 });
  });

  it('首个提交和合并提交都能列出改动文件', async () => {
    const { git, repo } = sharedScenario('branchy');
    const root = repo.git('rev-list', '--max-parents=0', 'HEAD').trim();
    expect((await log.getCommitDetail(git, root)).files).toEqual([
      { path: 'README.md', oldPath: undefined, status: 'added', insertions: 1, deletions: 0 },
    ]);

    const mergeHash = repo.git('rev-parse', 'v1.0.0').trim();
    const mergeDetail = await log.getCommitDetail(git, mergeHash);
    expect(mergeDetail.parents).toHaveLength(2);
    expect(mergeDetail.files.map(file => file.path)).toEqual(['src/login.ts']);
  });

  it('重命名、新增、删除的文件状态和路径正确', async () => {
    const { git, repo } = sharedScenario('renames');
    const detail = await log.getCommitDetail(git, repo.git('rev-parse', 'HEAD').trim());
    const byPath = new Map(detail.files.map(file => [file.path, file]));
    expect(byPath.get('docs/new-name.md')).toMatchObject({ status: 'renamed', oldPath: 'docs/old-name.md' });
    expect(byPath.get('added.txt')).toMatchObject({ status: 'added', insertions: 1 });
    expect(byPath.get('to-delete.txt')).toMatchObject({ status: 'deleted', deletions: 1 });
  });

  it('能取到各种来源的文件 diff', async () => {
    const { git, repo } = useScenario('dirty');
    expect(await log.getFileDiff(git, 'UNSTAGED', 'src/main.ts')).toContain('+const b = 20;');
    expect(await log.getFileDiff(git, 'STAGED', 'staged-new.txt')).toContain('+staged');
    const untracked = await log.getFileDiff(git, 'UNTRACKED', 'new dir/新文件.txt');
    expect(untracked).toContain('@@ -0,0 +1 @@');
    expect(untracked).toContain('+untracked');
    const rootDiff = await log.getFileDiff(git, repo.git('rev-parse', 'HEAD').trim(), 'src/main.ts');
    expect(rootDiff).toContain('+const a = 1;');
  });
});

describe('GraphLayout', () => {
  it('合并提交引出第二条线，分叉点收回', async () => {
    const { git } = sharedScenario('branchy');
    const commits = GraphLayout.assignLanes(await log.getLog(git, { maxCount: 100, allBranches: false, branch: 'main' }), COLORS);
    const mergeCommit = commits.find(item => item.parents.length === 2)!;
    expect(mergeCommit.mergeLines).toEqual([
      expect.objectContaining({ type: 'merge', fromLane: 0, toLane: 1 }),
    ]);
    const forkPoint = commits.find(item => item.subject === 'fix: multi line')!;
    expect(forkPoint.mergeLines).toEqual([expect.objectContaining({ type: 'fork', fromLane: 1, toLane: 0 })]);
    expect(commits[commits.length - 1].lane).toBe(0);
  });

  it('一万个提交也能很快算完', () => {
    const commits = Array.from({ length: 10000 }, (_, row) => ({
      hash: `h${row}`, shortHash: `h${row}`, subject: '', author: '', authorEmail: '', date: '', dateRelative: '',
      parents: row < 9999 ? [`h${row + 1}`] : [], refs: [], isHead: row === 0,
    }));
    const startedAt = Date.now();
    const result = GraphLayout.assignLanes(commits, COLORS);
    expect(Date.now() - startedAt).toBeLessThan(500);
    expect(result.every(item => item.lane === 0)).toBe(true);
  });
});

describe('branches', () => {
  it('名字带斜杠的本地分支不会被当成远程分支', async () => {
    const { git } = sharedScenario('branchy');
    const all = await branches.getBranches(git);
    const local = all.filter(branch => !branch.isRemote).map(branch => branch.name).sort();
    const remoteNames = all.filter(branch => branch.isRemote).map(branch => branch.name).sort();
    expect(local).toEqual(['develop', 'feature/login', 'main']);
    expect(remoteNames).toEqual(['origin/develop', 'origin/feature/login', 'origin/main']);
    expect(all.find(branch => branch.name === 'main')).toMatchObject({ isHead: true, upstream: 'origin/main', ahead: 1, behind: 0 });
  });

  it('取当前分支和跟踪关系', async () => {
    const { git } = sharedScenario('branchy');
    expect(await branches.getCurrentBranch(git)).toBe('main');
    expect(await branches.getUpstream(git, 'feature/login')).toEqual({ remote: 'origin', branch: 'feature/login' });
    const detached = useScenario('detached');
    expect(await branches.getCurrentBranch(detached.git)).toBeUndefined();
  });

  it('新建、切换、删除分支', async () => {
    const { git } = useScenario('branchy');
    await branches.createBranch(git, 'topic/new', 'develop');
    expect(await branches.getCurrentBranch(git)).toBe('topic/new');
    await branches.checkout(git, 'main');
    await branches.deleteBranch(git, 'topic/new', true);
    expect((await branches.getBranches(git)).map(branch => branch.name)).not.toContain('topic/new');
    await branches.deleteRemoteBranch(git, 'origin/feature/login');
    expect((await branches.getBranches(git)).map(branch => branch.name)).not.toContain('origin/feature/login');
  });
});

describe('commit', () => {
  it('提交说明支持多行和特殊字符，可以 amend', async () => {
    const { git, repo } = useScenario('dirty');
    await commit.stageFile(git, 'docs/说明 文档.md');
    await commit.commit(git, 'docs: 更新 "说明"\n\n$HOME `x` 第二段');
    expect(await commit.getLastCommitMessage(git)).toBe('docs: 更新 "说明"\n\n$HOME `x` 第二段');
    expect(repo.git('-c', 'core.quotepath=false', 'show', '--name-only', '--format=', 'HEAD')).toContain('docs/说明 文档.md');

    await commit.commit(git, 'docs: amended', { amend: true, signoff: true });
    expect(await commit.getLastCommitMessage(git)).toBe('docs: amended\n\nSigned-off-by: Test User <test@example.com>');
    expect(repo.git('rev-list', '--count', 'HEAD').trim()).toBe('2');
  });

  it('回滚文件、撤销一块改动', async () => {
    const { git, repo } = useScenario('dirty');
    await commit.rollbackFile(git, 'docs/说明 文档.md');
    expect(repo.read('docs/说明 文档.md')).toBe('第一行\n');

    const patch = [
      '--- a/src/main.ts', '+++ b/src/main.ts', '@@ -1,3 +1,3 @@',
      ' const a = 1;', '-const b = 2;', '+const b = 20;', ' const c = 3;', '',
    ].join('\n');
    await commit.revertHunk(git, patch, false);
    expect(repo.read('src/main.ts')).toBe('const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\n');
  });
});

describe('remote', () => {
  it('推送已有跟踪关系的分支', async () => {
    const { git, repo } = useScenario('branchy');
    expect(await remote.push(git)).toEqual({ remote: 'origin', branch: 'main', setUpstream: false });
    expect(repo.git('rev-parse', 'origin/main')).toBe(repo.git('rev-parse', 'main'));
  });

  it('推送新分支时自动建立跟踪关系', async () => {
    const { git } = useScenario('branchy');
    await branches.createBranch(git, 'feature/new');
    expect(await remote.push(git)).toEqual({ remote: 'origin', branch: 'feature/new', setUpstream: true });
    expect(await branches.getUpstream(git, 'feature/new')).toEqual({ remote: 'origin', branch: 'feature/new' });
  });

  it('没有远程仓库时给出明确报错', async () => {
    const { git } = sharedScenario('linear');
    await expect(remote.push(git)).rejects.toThrow('没有配置远程仓库');
  });
});

describe('merge', () => {
  it('读出冲突文件的三个版本和带标记的文本', async () => {
    const { git } = useScenario('conflict');
    const conflict = await merge.getMergeConflict(git, 'a.txt');
    expect(conflict.base).toContain('two');
    expect(conflict.ours).toContain('TWO ours');
    expect(conflict.theirs).toContain('TWO theirs');
    expect(conflict.raw).toContain('<<<<<<< main');
    expect(conflict.raw).toContain('>>>>>>> feature/theirs');
  });

  it('保存合并结果时保持文件原来的 CRLF 换行', async () => {
    const { git, repo } = useScenario('conflict');
    await merge.saveMergeResult(git, 'b.txt', 'alpha\nBETA merged\ngamma\n');
    expect(fs.readFileSync(path.join(repo.root, 'b.txt'), 'utf8')).toBe('alpha\r\nBETA merged\r\ngamma\r\n');
    await merge.saveMergeResult(git, 'a.txt', 'one\nmerged\n');
    expect(repo.read('a.txt')).toBe('one\nmerged\n');
    await merge.markResolved(git, 'a.txt');
    expect(await status.getConflictedFiles(git)).toEqual(['b.txt']);
  });
});
