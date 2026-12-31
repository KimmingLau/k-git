import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import * as branches from '../src/git/branches';
import { GitError } from '../src/git/GitRunner';
import { GraphLayout } from '../src/git/GraphLayout';
import * as log from '../src/git/log';
import * as merge from '../src/git/merge';
import * as remote from '../src/git/remote';
import * as stash from '../src/git/stash';
import * as status from '../src/git/status';
import { sharedScenario, useScenario } from './helpers';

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
    expect(await log.getLog(git, options)).toEqual({ commits: [], hasMore: false });
  });

  it('读取所有分支的提交，带父提交和引用', async () => {
    const { git, repo } = sharedScenario('branchy');
    const { commits } = await log.getLog(git, options);
    const head = repo.git('rev-parse', 'HEAD').trim();

    expect(commits[0].hash).toBe(head);
    expect(commits[0].isHead).toBe(true);
    expect(commits[0].refs).toEqual([{ name: 'main', kind: 'branch', current: true }]);
    expect(commits[0].timestamp).toBeGreaterThan(1_700_000_000);
    expect(commits.map(item => item.subject)).toContain('chore: dev flag');
    const mergeCommit = commits.find(item => item.subject.startsWith('Merge branch'));
    expect(mergeCommit?.parents).toHaveLength(2);
    // origin/HEAD 这种别名不算引用
    expect(mergeCommit?.refs).toEqual([
      { name: 'v1.0.0', kind: 'tag', current: false },
      { name: 'origin/main', kind: 'remote', current: false },
    ]);
    const root = commits.find(item => item.subject === 'init');
    expect(root?.parents).toEqual([]);
  });

  it('可以按分支、作者、提交说明过滤', async () => {
    const { git } = sharedScenario('branchy');
    const onDevelop = (await log.getLog(git, { ...options, branch: 'develop' })).commits;
    expect(onDevelop[0].subject).toBe('chore: dev flag');
    expect(onDevelop.map(item => item.subject)).not.toContain('feat: version 6 (not pushed)');

    const byMessage = (await log.getLog(git, { ...options, search: 'LOGIN' })).commits;
    expect(byMessage.map(item => item.subject).sort()).toEqual([
      'feat: login', 'feat: login returns true', "Merge branch 'feature/login'",
    ].sort());

    expect((await log.getLog(git, { ...options, author: 'nobody' })).commits).toEqual([]);

    const byPath = (await log.getLog(git, { ...options, path: 'src/login.ts' })).commits;
    expect(byPath.map(item => item.subject)).toEqual(['feat: login returns true', 'feat: login']);

    // 测试仓库的提交时间固定在 2026 年初，之后的时间范围里应该只有刚才那个没推送的提交之外都被排除
    expect((await log.getLog(git, { ...options, since: '2099-01-01' })).commits).toEqual([]);
  });

  it('搜索词是提交 hash 时定位到那个提交', async () => {
    const { git, repo } = sharedScenario('branchy');
    const target = repo.git('rev-parse', 'develop').trim();
    const found = (await log.getLog(git, { ...options, search: target.slice(0, 8) })).commits;
    expect(found.map(item => item.hash)).toEqual([target]);
  });

  it('分页：只取指定条数，并报告后面还有没有', async () => {
    const { git } = sharedScenario('linear');
    const firstPage = await log.getLog(git, { maxCount: 2, allBranches: true });
    expect(firstPage.commits).toHaveLength(2);
    expect(firstPage.hasMore).toBe(true);
    const everything = await log.getLog(git, { maxCount: 5, allBranches: true });
    expect(everything.commits).toHaveLength(5);
    expect(everything.hasMore).toBe(false);
  });

  it('导出补丁、和工作区比较', async () => {
    const { git, repo } = useScenario('dirty');
    const head = repo.git('rev-parse', 'HEAD').trim();
    expect(await log.getPatch(git, head)).toContain('Subject: [PATCH] init');
    const files = await log.getChangedFiles(git, head);
    expect(files.map(file => file.path)).toContain('src/main.ts');
    expect(files.find(file => file.path === 'was renamed.txt')).toMatchObject({ status: 'renamed', oldPath: 'will rename.txt' });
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

});

describe('GraphLayout', () => {
  it('合并提交引出第二条线，分叉点收回', async () => {
    const { git } = sharedScenario('branchy');
    const commits = GraphLayout.assignLanes((await log.getLog(git, { maxCount: 100, allBranches: false, branch: 'main' })).commits);
    const mergeCommit = commits.find(item => item.parents.length === 2)!;
    expect(mergeCommit.mergeLines).toEqual([{ type: 'merge', fromLane: 0, toLane: 1, color: 1 }]);
    // 分出去的那条线从头到尾是同一个颜色，主线是另一个颜色
    const branchCommits = commits.filter(item => item.lane === 1);
    expect(branchCommits.length).toBeGreaterThan(0);
    expect(new Set(branchCommits.map(item => item.laneColor))).toEqual(new Set([1]));
    expect(new Set(commits.filter(item => item.lane === 0).map(item => item.laneColor))).toEqual(new Set([0]));
    const forkPoint = commits.find(item => item.subject === 'fix: multi line')!;
    expect(forkPoint.mergeLines).toEqual([expect.objectContaining({ type: 'fork', fromLane: 1, toLane: 0 })]);
    expect(commits[commits.length - 1].lane).toBe(0);
  });

  it('一万个提交也能很快算完', () => {
    const commits = Array.from({ length: 10000 }, (_, row) => ({
      hash: `h${row}`, shortHash: `h${row}`, subject: '', author: '', authorEmail: '', timestamp: 0,
      parents: row < 9999 ? [`h${row + 1}`] : [], refs: [], isHead: row === 0,
    }));
    const startedAt = Date.now();
    const result = GraphLayout.assignLanes(commits);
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

  it('被别的 worktree 占用的分支带上那个 worktree 的目录，当前分支和没被占用的分支不带', async () => {
    const { repo, git } = sharedScenario('worktree');
    const all = await branches.getBranches(git);
    const worktreePath = (name: string) => all.find(branch => branch.name === name)?.worktreePath;
    expect(worktreePath('feature/login')).toBe(`${repo.root}-worktree`.replace(/\\/g, '/'));
    expect(worktreePath('main')).toBeUndefined();
    expect(worktreePath('develop')).toBeUndefined();
    expect(worktreePath('origin/feature/login')).toBeUndefined();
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
    await branches.renameBranch(git, 'topic/new', 'topic/renamed');
    expect(await branches.getCurrentBranch(git)).toBe('topic/renamed');
    await branches.renameBranch(git, 'topic/renamed', 'topic/new');
    await branches.checkout(git, 'main');
    await branches.deleteBranch(git, 'topic/new', true);
    expect((await branches.getBranches(git)).map(branch => branch.name)).not.toContain('topic/new');
    await branches.deleteRemoteBranch(git, 'origin/feature/login');
    expect((await branches.getBranches(git)).map(branch => branch.name)).not.toContain('origin/feature/login');

    // 检出远程分支：本地没有同名分支就新建并跟踪，已有就直接切过去
    await branches.deleteBranch(git, 'develop', true);
    expect(await branches.checkoutRemoteBranch(git, 'origin/develop', ['main'])).toBe('develop');
    expect(await branches.getUpstream(git, 'develop')).toEqual({ remote: 'origin', branch: 'develop' });
  });
});

describe('remote', () => {
  it('推送前算出会推什么：已有跟踪关系的分支', async () => {
    const { git, repo } = useScenario('branchy');
    const plan = await remote.planPush(git);
    expect(plan).toEqual({
      branch: 'main', remote: 'origin', remoteBranch: 'main', isNewBranch: false,
      commits: ['feat: version 6 (not pushed)'], behind: 0,
    });
    await remote.push(git, plan);
    expect(repo.git('rev-parse', 'origin/main')).toBe(repo.git('rev-parse', 'main'));
    expect((await remote.planPush(git)).commits).toEqual([]);
  });

  it('推送新分支时自动建立跟踪关系', async () => {
    const { git } = useScenario('branchy');
    await branches.createBranch(git, 'feature/new');
    const plan = await remote.planPush(git);
    expect(plan).toMatchObject({ branch: 'feature/new', remote: 'origin', remoteBranch: 'feature/new', isNewBranch: true });
    // 新分支要推的是远程还没有的提交
    expect(plan.commits).toEqual(['feat: version 6 (not pushed)']);
    await remote.push(git, plan);
    expect(await branches.getUpstream(git, 'feature/new')).toEqual({ remote: 'origin', branch: 'feature/new' });
  });

  it('远程有本地没有的提交时报告落后数量；强推用 --force-with-lease', async () => {
    const { git, repo } = useScenario('branchy');
    repo.git('reset', '--hard', 'HEAD~2');
    repo.write('diverged.txt', 'x\n');
    repo.commit('diverged');
    const plan = await remote.planPush(git);
    // 远程上多出来的是合并提交和它带进来的两个提交
    expect(plan.behind).toBe(3);
    await expect(remote.push(git, plan)).rejects.toThrow();
    await remote.push(git, plan, { force: true });
    expect(repo.git('rev-parse', 'origin/main')).toBe(repo.git('rev-parse', 'main'));
  });

  it('拉取：merge 或 rebase，本地未提交的改动自动保留', async () => {
    const { git, repo } = useScenario('branchy');
    // 让本地落后远程一个提交，同时工作区有没提交的改动
    repo.git('push', 'origin', 'main');
    repo.git('reset', '--hard', 'HEAD~1');
    repo.write('README.md', '# local edit\n');
    await remote.pull(git, 'rebase');
    expect(repo.git('log', '-1', '--format=%s').trim()).toBe('feat: version 6 (not pushed)');
    expect(repo.read('README.md')).toBe('# local edit\n');
  });

  it('不切换分支直接更新另一个分支；获取时清掉远程已删除的分支', async () => {
    const { git, repo } = useScenario('branchy');
    repo.git('branch', '-f', 'develop', 'develop~1');
    await remote.updateBranch(git, 'develop');
    expect(repo.git('rev-parse', 'develop')).toBe(repo.git('rev-parse', 'origin/develop'));

    repo.git('push', 'origin', '--delete', 'feature/login');
    repo.git('update-ref', 'refs/remotes/origin/feature/login', 'HEAD');
    await remote.fetchAll(git);
    expect((await branches.getBranches(git)).map(branch => branch.name)).not.toContain('origin/feature/login');
  });

  it('没有远程仓库时给出明确报错', async () => {
    const { git } = sharedScenario('linear');
    await expect(remote.planPush(git)).rejects.toThrow('no remote configured');
  });
});

describe('tags 和 stash', () => {
  it('新建轻量和带说明的 tag、列出、推送、删除', async () => {
    const { git, repo } = useScenario('branchy');
    await branches.createTag(git, 'v2.0.0', 'HEAD');
    await branches.createTag(git, 'v2.1.0', 'HEAD', 'release notes');
    expect(repo.git('cat-file', '-t', 'v2.0.0').trim()).toBe('commit');
    expect(repo.git('cat-file', '-t', 'v2.1.0').trim()).toBe('tag');
    expect((await branches.getTags(git)).map(tag => tag.name).sort()).toEqual(['v1.0.0', 'v2.0.0', 'v2.1.0']);
    await remote.pushTag(git, 'v2.0.0');
    expect(repo.git('ls-remote', '--tags', 'origin')).toContain('refs/tags/v2.0.0');
    await remote.deleteRemoteTag(git, 'v2.0.0');
    expect(repo.git('ls-remote', '--tags', 'origin')).not.toContain('refs/tags/v2.0.0');
    await branches.deleteTag(git, 'v2.0.0');
    expect((await branches.getTags(git)).map(tag => tag.name)).not.toContain('v2.0.0');
  });

  it('stash：列出、存入（含未跟踪文件）、应用、删除、建分支', async () => {
    const { git, repo } = useScenario('stash');
    expect((await stash.getStashes(git)).map(entry => [entry.ref, entry.message])).toEqual([
      ['stash@{0}', 'second stash'], ['stash@{1}', 'first stash'],
    ]);
    repo.write('untracked.txt', 'new\n');
    await stash.stashChanges(git, 'with untracked');
    expect(repo.git('status', '--short').trim()).toBe('');
    await stash.popStash(git, 'stash@{0}');
    expect(repo.read('untracked.txt')).toBe('new\n');
    repo.remove('untracked.txt');

    await stash.applyStash(git, 'stash@{1}');
    expect(repo.read('src/app.ts')).toContain('version = 100');
    repo.git('checkout', '--', '.');
    await stash.dropStash(git, 'stash@{1}');
    expect(await stash.getStashes(git)).toHaveLength(1);
    await stash.branchFromStash(git, 'from-stash', 'stash@{0}');
    expect(await branches.getCurrentBranch(git)).toBe('from-stash');
    expect(await stash.getStashes(git)).toEqual([]);
  });
});

describe('merge', () => {
  it('读出冲突文件的三个版本和两边的名字', async () => {
    const { git } = sharedScenario('conflict');
    const conflict = await merge.getMergeConflict(git, 'a.txt');
    expect(conflict.base).toContain('two');
    expect(conflict.ours).toContain('TWO ours');
    expect(conflict.theirs).toContain('TWO theirs');
    expect(conflict).toMatchObject({
      oursLabel: 'main', theirsLabel: 'feature/theirs', oursDeleted: false, theirsDeleted: false, unsupported: false,
    });
  });

  it('三个版本的换行都统一成 LF', async () => {
    const { git } = sharedScenario('conflict');
    const conflict = await merge.getMergeConflict(git, 'b.txt');
    expect(conflict.base).toBe('alpha\nbeta\ngamma\n');
    expect(conflict.ours).toBe('alpha\nBETA ours\ngamma\n');
    expect(conflict.theirs).toBe('alpha\nBETA theirs\ngamma\n');
  });

  it('变基时，对方的名字是正在处理的那个提交', async () => {
    const { git } = sharedScenario('rebaseInProgress');
    const conflict = await merge.getMergeConflict(git, 'a.txt');
    expect(conflict.oursLabel).toBe('HEAD');
    expect(conflict.theirsLabel).toMatch(/^[0-9a-f]{7,} topic change$/);
    expect(conflict.ours).toBe('main\n');
    expect(conflict.theirs).toBe('topic\n');
  });

  it('一边删除了文件时标出是哪一边', async () => {
    const { git } = sharedScenario('deleteConflict');
    expect(await merge.getMergeConflict(git, 'deleted-by-us.txt')).toMatchObject({ oursDeleted: true, theirsDeleted: false });
    expect(await merge.getMergeConflict(git, 'deleted-by-them.txt')).toMatchObject({ oursDeleted: false, theirsDeleted: true });
  });

  it('不是 UTF-8 编码的文件标记为不能逐行合并', async () => {
    const { git } = sharedScenario('encodingConflict');
    expect((await merge.getMergeConflict(git, 'gbk.txt')).unsupported).toBe(true);
  });

  it('整个文件接受某一边的版本', async () => {
    const { git, repo } = useScenario('conflict');
    await merge.acceptSide(git, ['a.txt'], 'theirs');
    expect(repo.read('a.txt')).toBe('one\nTWO theirs\nthree\n\nfour\nFIVE theirs\nsix\n');
    await merge.acceptSide(git, ['b.txt'], 'ours');
    expect(fs.readFileSync(path.join(repo.root, 'b.txt'), 'utf8')).toBe('alpha\r\nBETA ours\r\ngamma\r\n');
    expect(await status.getConflictedFiles(git)).toEqual([]);
  });

  it('接受的那一边把文件删了，文件就被删除；另一边则保留内容', async () => {
    const { git, repo } = useScenario('deleteConflict');
    await merge.acceptSide(git, ['deleted-by-us.txt', 'deleted-by-them.txt'], 'ours');
    expect(fs.existsSync(path.join(repo.root, 'deleted-by-us.txt'))).toBe(false);
    expect(repo.read('deleted-by-them.txt')).toBe('ours change\n');
    expect(await status.getConflictedFiles(git)).toEqual([]);
  });

  it('接受某一边时不改动 GBK 文件的字节', async () => {
    const { git, repo } = useScenario('encodingConflict');
    await merge.acceptSide(git, ['gbk.txt'], 'theirs');
    expect([...fs.readFileSync(path.join(repo.root, 'gbk.txt'))]).toEqual([0xd6, 0xd0, 0xce, 0xc4, 0x32, 0x0a]);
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
