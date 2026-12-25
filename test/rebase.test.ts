import { describe, expect, it } from 'vitest';
import { continueOperation } from '../src/git/operation';
import * as rebase from '../src/git/rebase';
import * as plan from '../src/git/rebasePlan';
import { RebaseStep } from '../src/git/types';
import { sharedScenario, useScenario } from './helpers';

/** 当前分支的提交说明标题，从新到旧 */
function subjects(repo: { git: (...args: string[]) => string }): string[] {
  return repo.git('log', '--format=%s').trim().split('\n');
}

describe('getRebaseCommits', () => {
  it('列出某个提交之后到 HEAD 的提交，从旧到新，带完整说明', async () => {
    const { git, repo } = sharedScenario('linear');
    const base = repo.git('rev-parse', 'HEAD~2').trim();
    const commits = await rebase.getRebaseCommits(git, base);
    expect(commits.map(commit => commit.subject)).toEqual(['feat: version 3', 'fix: multi line']);
    expect(commits[1].message).toBe('fix: multi line\n\nfirst body line\nsecond body line');
    expect(commits.every(commit => !commit.isMerge && !commit.pushed)).toBe(true);
  });

  it('不给起点时从第一个提交开始列', async () => {
    const { git } = sharedScenario('linear');
    expect((await rebase.getRebaseCommits(git)).map(commit => commit.subject)[0]).toBe('init');
  });

  it('标出合并提交和已经推送过的提交', async () => {
    const { git } = sharedScenario('branchy');
    const commits = await rebase.getRebaseCommits(git);
    expect(commits.some(commit => commit.isMerge)).toBe(true);
    const last = commits[commits.length - 1];
    expect(last.subject).toBe('feat: version 6 (not pushed)');
    expect(last.pushed).toBe(false);
    expect(commits[0].pushed).toBe(true);
  });
});

describe('planning', () => {
  const commits = ['a', 'b', 'c', 'd'].map(hash => ({ hash, subject: hash, message: hash, author: '', timestamp: 0, isMerge: false, pushed: false }));

  it('压缩多个提交：被选中的提交挪到最早那个的后面', () => {
    expect(plan.planSquash(commits, ['d', 'b'])).toEqual([
      { hash: 'a', action: 'pick' }, { hash: 'b', action: 'pick' }, { hash: 'd', action: 'squash' }, { hash: 'c', action: 'pick' },
    ]);
  });

  it('fixup! 和 squash! 开头的提交自动排到它要修正的提交后面', () => {
    const list = [
      { ...commits[0], subject: 'feat: login' },
      { ...commits[1], subject: 'feat: logout' },
      { ...commits[2], subject: 'fixup! feat: login' },
      { ...commits[3], subject: 'squash! feat: logout' },
    ];
    expect(plan.planAutosquash(list)).toEqual([
      { hash: 'a', action: 'pick' }, { hash: 'c', action: 'fixup' }, { hash: 'b', action: 'pick' }, { hash: 'd', action: 'squash' },
    ]);
  });

  it('找不到要修正的提交时原样保留', () => {
    const list = [{ ...commits[0], subject: 'fixup! missing' }, commits[1]];
    expect(plan.planAutosquash(list)).toEqual([{ hash: 'a', action: 'pick' }, { hash: 'b', action: 'pick' }]);
  });

  it('检查步骤：第一个保留的提交不能是 squash 或 fixup', () => {
    expect(plan.findPlanProblem([{ hash: 'a', action: 'drop' }, { hash: 'b', action: 'squash' }])).toBe('squashFirst');
    expect(plan.findPlanProblem([{ hash: 'a', action: 'drop' }, { hash: 'b', action: 'drop' }])).toBe('allDropped');
    expect(plan.findPlanProblem([{ hash: 'a', action: 'pick' }, { hash: 'b', action: 'fixup' }])).toBeUndefined();
  });
});

describe('interactiveRebase', () => {
  /** 建一个 linear 仓库，返回从旧到新的提交（不含 init）和默认的全部保留步骤 */
  async function setup() {
    const { git, repo } = useScenario('linear');
    const base = repo.git('rev-parse', 'HEAD~4').trim();
    const commits = await rebase.getRebaseCommits(git, base);
    const steps: RebaseStep[] = commits.map(commit => ({ hash: commit.hash, action: 'pick' }));
    return { git, repo, base, commits, steps };
  }

  it('修改较早提交的说明，后面的提交内容不变', async () => {
    const { git, repo, base, steps } = await setup();
    steps[1] = { ...steps[1], action: 'reword', message: 'feat: second version\n\nwith "quotes" and 中文' };
    await rebase.interactiveRebase(git, base, steps);
    expect(subjects(repo)).toEqual(['fix: multi line', 'feat: version 3', 'feat: second version', 'feat: version 1', 'init']);
    expect(repo.git('log', '-1', '--format=%B', 'HEAD~2').trim()).toBe('feat: second version\n\nwith "quotes" and 中文');
    expect(repo.read('src/app.ts')).toBe('export const version = 4;\n');
  });

  it('删除一个提交', async () => {
    const { git, repo, base, steps } = await setup();
    // 删掉最后一个提交不会产生冲突
    steps[3] = { ...steps[3], action: 'drop' };
    await rebase.interactiveRebase(git, base, steps);
    expect(subjects(repo)).toEqual(['feat: version 3', 'feat: version 2', 'feat: version 1', 'init']);
    expect(repo.read('src/app.ts')).toBe('export const version = 3;\n');
  });

  it('范围里的提交全部删除：分支退回到起点，本地改动还在', async () => {
    const { git, repo, steps } = await setup();
    repo.write('README.md', '# demo edited\n');
    const base = repo.git('rev-parse', 'HEAD~2').trim();
    await rebase.interactiveRebase(git, base, steps.slice(2).map(step => ({ ...step, action: 'drop' as const })));
    expect(subjects(repo)).toEqual(['feat: version 2', 'feat: version 1', 'init']);
    expect(repo.read('README.md')).toBe('# demo edited\n');
  });

  it('squash 把说明接在一起，fixup 丢掉自己的说明', async () => {
    const { git, repo, base, steps } = await setup();
    steps[1] = { ...steps[1], action: 'squash' };
    steps[2] = { ...steps[2], action: 'fixup' };
    await rebase.interactiveRebase(git, base, steps);
    expect(subjects(repo)).toEqual(['fix: multi line', 'feat: version 1', 'init']);
    expect(repo.git('log', '-1', '--format=%B', 'HEAD~1').trim()).toBe('feat: version 1\n\nfeat: version 2');
    expect(repo.git('show', 'HEAD~1:src/app.ts')).toBe('export const version = 3;\n');
  });

  it('squash 可以带上用户改过的说明', async () => {
    const { git, repo, base, steps } = await setup();
    steps[0] = { ...steps[0], action: 'reword', message: 'feat: versions' };
    steps[1] = { ...steps[1], action: 'squash', message: 'details of version 2' };
    await rebase.interactiveRebase(git, base, steps);
    expect(repo.git('log', '-1', '--format=%B', 'HEAD~2').trim()).toBe('feat: versions\n\ndetails of version 2');
  });

  it('从第一个提交开始改写', async () => {
    const { git, repo } = useScenario('linear');
    const commits = await rebase.getRebaseCommits(git);
    const steps: RebaseStep[] = commits.map(commit => ({ hash: commit.hash, action: 'pick' }));
    steps[0] = { ...steps[0], action: 'reword', message: 'chore: first commit' };
    await rebase.interactiveRebase(git, undefined, steps);
    expect(subjects(repo)[4]).toBe('chore: first commit');
    expect(subjects(repo)).toHaveLength(5);
  });

  it('没提交的本地改动在改写后还在', async () => {
    const { git, repo, base, steps } = await setup();
    repo.write('README.md', '# demo edited\n');
    steps[3] = { ...steps[3], action: 'reword', message: 'fix: reworded' };
    await rebase.interactiveRebase(git, base, steps);
    expect(subjects(repo)[0]).toBe('fix: reworded');
    expect(repo.read('README.md')).toBe('# demo edited\n');
  });

  it('调整顺序产生冲突时停下来；解决后继续，后面的改说明照样生效', async () => {
    const { git, repo, base, steps } = await setup();
    // 把 version 3 挪到 version 1 前面：同一行的改动，必然冲突
    const reordered = [steps[2], steps[0], steps[1], { ...steps[3], action: 'reword' as const, message: 'fix: last one' }];
    await expect(rebase.interactiveRebase(git, base, reordered)).rejects.toThrow();
    expect(repo.git('status', '--short').trim()).toMatch(/^(UU|AA|DU|UD) /);

    // 每次冲突都用同一个内容解决，直到变基结束
    for (let round = 0; round < 5 && repo.git('status', '--short').trim() !== ''; round++) {
      repo.write('src/app.ts', `export const version = ${10 + round};\n`);
      repo.git('add', '-A');
      await continueOperation(git, 'rebase').catch(() => undefined);
    }
    expect(subjects(repo)).toEqual(['fix: last one', 'feat: version 2', 'feat: version 1', 'feat: version 3', 'init']);
  });

  it('要改说明的提交在解决冲突后变成空的被丢掉时，不会把说明错改到前一个提交上', async () => {
    const { git, repo, base, steps } = await setup();
    const reordered = [steps[2], steps[0], steps[1], { ...steps[3], action: 'reword' as const, message: 'fix: last one' }];
    await expect(rebase.interactiveRebase(git, base, reordered)).rejects.toThrow();
    // 第三轮冲突是最后那个提交：把文件解决成和上一个提交一样的内容，这个提交就没有改动了
    for (let round = 0; round < 5 && repo.git('status', '--short').trim() !== ''; round++) {
      repo.write('src/app.ts', `export const version = ${round};\n`);
      repo.git('add', '-A');
      await continueOperation(git, 'rebase').catch(() => undefined);
    }
    expect(subjects(repo)).toEqual(['feat: version 2', 'feat: version 1', 'feat: version 3', 'init']);
  });

  it('步骤和实际的提交对不上时拒绝执行，不改动历史', async () => {
    const { git, repo, base, steps } = await setup();
    const before = repo.git('rev-parse', 'HEAD').trim();
    await expect(rebase.interactiveRebase(git, base, steps.slice(1))).rejects.toThrow();
    expect(repo.git('rev-parse', 'HEAD').trim()).toBe(before);
  });
});

describe('undoLastCommit', () => {
  it('撤销最后一个提交，改动留在工作区', async () => {
    const { git, repo } = useScenario('linear');
    await rebase.undoLastCommit(git);
    expect(subjects(repo)[0]).toBe('feat: version 3');
    expect(repo.read('src/app.ts')).toBe('export const version = 4;\n');
  });
});
