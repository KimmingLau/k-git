import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';
import { collectKeys } from '../scripts/list-i18n-keys';
import * as changes from '../src/git/changes';
import * as commit from '../src/git/commit';
import * as operation from '../src/git/operation';
import { RepositoryManager } from '../src/git/RepositoryManager';
import { setLocale, t } from '../src/i18n';
import { zhCn } from '../src/i18n.zh-cn';
import { useScenario } from './helpers';

/** git status --short 的输出，按行排好，方便断言 */
function shortStatus(repo: { git: (...args: string[]) => string }): string[] {
  // 带空格的路径会被 git 加上引号，去掉以便比较
  return repo.git('-c', 'core.quotepath=false', 'status', '--short', '-uall')
    .replace(/"/g, '').split('\n').filter(Boolean).sort();
}

describe('getChanges', () => {
  it('把各种状态归成提交面板里的改动类型', async () => {
    const { git } = useScenario('dirty');
    const byPath = new Map((await changes.getChanges(git)).map(change => [change.path, change]));
    expect(byPath.get('src/main.ts')?.kind).toBe('modified');
    expect(byPath.get('docs/说明 文档.md')?.kind).toBe('modified');
    expect(byPath.get('was renamed.txt')).toEqual({ path: 'was renamed.txt', oldPath: 'will rename.txt', kind: 'renamed' });
    expect(byPath.get('will-delete.txt')?.kind).toBe('deleted');
    expect(byPath.get('staged-new.txt')?.kind).toBe('added');
    expect(byPath.get('new dir/新文件.txt')?.kind).toBe('untracked');
  });

  it('冲突文件归为 conflict', async () => {
    const { git } = useScenario('conflict');
    expect((await changes.getChanges(git)).map(change => change.kind)).toEqual(['conflict', 'conflict']);
  });

  it('仓库里套着的仓库不算改动，否则一勾选就会把它当成链接提交进去', async () => {
    const { git } = useScenario('nested');
    expect(await changes.getChanges(git)).toEqual([{ path: 'group/plain.txt', oldPath: undefined, kind: 'untracked' }]);
  });
});

describe('commitChanges', () => {
  it('只提交勾选的文件，其他改动和命令行里暂存的文件原样保留', async () => {
    const { git, repo } = useScenario('dirty');
    await commit.commitChanges(git, 'feat: 只提交两个文件\n\n第二段 $HOME `x`', [
      { path: 'src/main.ts' },
      { path: 'new dir/新文件.txt' },
    ]);

    expect(repo.git('log', '-1', '--format=%B').trim()).toBe('feat: 只提交两个文件\n\n第二段 $HOME `x`');
    expect(repo.git('-c', 'core.quotepath=false', 'show', '--name-status', '--format=', 'HEAD').trim().split('\n').sort())
      .toEqual(['A\tnew dir/新文件.txt', 'M\tsrc/main.ts']);
    // 没勾选的还在；staged-new.txt 和重命名是提交前就暂存的，仍然是暂存状态
    expect(shortStatus(repo)).toEqual([
      ' D will-delete.txt',
      ' M docs/说明 文档.md',
      'A  staged-new.txt',
      'R  will rename.txt -> was renamed.txt',
    ].sort());
  });

  it('可以提交删除和重命名', async () => {
    const { git, repo } = useScenario('dirty');
    await commit.commitChanges(git, 'chore: delete and rename', [
      { path: 'will-delete.txt' },
      { path: 'was renamed.txt', oldPath: 'will rename.txt' },
    ]);
    expect(repo.git('show', '--name-status', '-M', '--format=', 'HEAD').trim().split('\n').sort())
      .toEqual(['D\twill-delete.txt', 'R100\twill rename.txt\twas renamed.txt']);
    expect(shortStatus(repo)).not.toContain(' D will-delete.txt');
  });

  it('文件名里有通配符字符时按字面处理', async () => {
    const { git, repo } = useScenario('linear');
    repo.write('[a].txt', 'bracket\n');
    repo.write('a.txt', 'plain\n');
    await commit.commitChanges(git, 'add bracket file', [{ path: '[a].txt' }]);
    expect(repo.git('show', '--name-only', '--format=', 'HEAD').trim()).toBe('[a].txt');
    expect(shortStatus(repo)).toEqual(['?? a.txt']);
  });

  it('空仓库的第一次提交', async () => {
    const { git, repo } = useScenario('empty');
    repo.write('first.txt', 'hello\n');
    repo.write('second.txt', 'not yet\n');
    await commit.commitChanges(git, 'first commit', [{ path: 'first.txt' }]);
    expect(repo.git('rev-list', '--count', 'HEAD').trim()).toBe('1');
    expect(shortStatus(repo)).toEqual(['?? second.txt']);
  });

  it('amend 可以只改提交说明，也可以带上新勾选的文件', async () => {
    const { git, repo } = useScenario('dirty');
    await commit.commitChanges(git, 'init (reworded)', [], { amend: true });
    expect(repo.git('log', '-1', '--format=%s').trim()).toBe('init (reworded)');
    expect(repo.git('rev-list', '--count', 'HEAD').trim()).toBe('1');

    await commit.commitChanges(git, 'init with main', [{ path: 'src/main.ts' }], { amend: true, signoff: true });
    expect(repo.git('rev-list', '--count', 'HEAD').trim()).toBe('1');
    expect(repo.git('show', 'HEAD:src/main.ts')).toContain('const d = 4;');
    expect(repo.git('log', '-1', '--format=%B')).toContain('Signed-off-by: Test User');
  });

  it('提交钩子照常执行；钩子拒绝时不提交，暂存区也不变', async () => {
    const { git, repo } = useScenario('dirty');
    const hook = path.join(repo.root, '.git', 'hooks', 'pre-commit');
    fs.writeFileSync(hook, '#!/bin/sh\necho "blocked by hook" >&2\nexit 1\n', { mode: 0o755 });
    const before = shortStatus(repo);
    await expect(commit.commitChanges(git, 'will fail', [{ path: 'src/main.ts' }])).rejects.toThrow('blocked by hook');
    expect(repo.git('rev-list', '--count', 'HEAD').trim()).toBe('1');
    expect(shortStatus(repo)).toEqual(before);
  });

  it('没有勾选任何文件时 git 拒绝提交', async () => {
    const { git } = useScenario('dirty');
    await expect(commit.commitChanges(git, 'empty', [])).rejects.toThrow();
  });
});

describe('rollbackChanges', () => {
  it('修改和删除恢复原样，新增变回未跟踪，重命名恢复原名', async () => {
    const { git, repo } = useScenario('dirty');
    const all = await changes.getChanges(git);
    await changes.rollbackChanges(git, all);
    expect(repo.read('src/main.ts')).toBe('const a = 1;\nconst b = 2;\nconst c = 3;\n');
    expect(repo.read('will-delete.txt')).toBe('delete me\n');
    expect(repo.read('will rename.txt')).toContain('rename me');
    expect(fs.existsSync(path.join(repo.root, 'was renamed.txt'))).toBe(false);
    // 新增的文件不删，只是不再被跟踪；原本未跟踪的文件不动
    expect(shortStatus(repo)).toEqual(['?? new dir/新文件.txt', '?? staged-new.txt']);
  });
});

describe('deleteFiles / ignoreFiles', () => {
  it('删除未跟踪的文件，或把它写进 .gitignore', async () => {
    const { git, repo } = useScenario('linear');
    repo.write('tmp/a.log', 'a\n');
    repo.write('b.log', 'b\n');
    await changes.deleteFiles(git, ['tmp/a.log']);
    expect(fs.existsSync(path.join(repo.root, 'tmp', 'a.log'))).toBe(false);

    await changes.ignoreFiles(git, ['b.log']);
    await changes.ignoreFiles(git, ['c.log']);
    expect(repo.read('.gitignore')).toBe('/b.log\n/c.log\n');
    expect(shortStatus(repo)).toEqual(['?? .gitignore']);
  });
});

describe('operation', () => {
  async function open(scenario: 'conflict' | 'rebaseInProgress' | 'linear') {
    const { repo, git } = useScenario(scenario);
    const repos = new RepositoryManager();
    await repos.discover([repo.root]);
    return { repo, git, repository: repos.active! };
  }

  it('识别仓库停在哪个操作上', async () => {
    expect(operation.getOperation((await open('conflict')).repository)).toBe('merge');
    expect(operation.getOperation((await open('rebaseInProgress')).repository)).toBe('rebase');
    expect(operation.getOperation((await open('linear')).repository)).toBeUndefined();
  });

  it('放弃合并后回到合并前', async () => {
    const { git, repo, repository } = await open('conflict');
    await operation.abortOperation(git, 'merge');
    expect(operation.getOperation(repository)).toBeUndefined();
    expect(shortStatus(repo)).toEqual([]);
  });

  it('解决冲突后继续变基', async () => {
    const { git, repo, repository } = await open('rebaseInProgress');
    repo.write('a.txt', 'resolved\n');
    repo.git('add', 'a.txt');
    await operation.continueOperation(git, 'rebase');
    expect(operation.getOperation(repository)).toBeUndefined();
    expect(repo.git('log', '-1', '--format=%s').trim()).toBe('topic change');
    expect(repo.read('a.txt')).toBe('resolved\n');
  });

  it('合并进行中时 commitAll 提交全部结果并结束合并', async () => {
    const { git, repo, repository } = await open('conflict');
    repo.write('a.txt', 'merged a\n');
    repo.write('b.txt', 'merged b\r\n');
    repo.git('add', 'a.txt', 'b.txt');
    await commit.commitAll(git, 'Merge branch feature/theirs');
    expect(operation.getOperation(repository)).toBeUndefined();
    expect(repo.git('log', '-1', '--format=%P').trim().split(' ')).toHaveLength(2);
  });
});

describe('getMessageHistory', () => {
  it('返回最近的提交说明，新的在前，不重复', async () => {
    const { git } = useScenario('linear');
    const history = await commit.getMessageHistory(git);
    expect(history[0]).toBe('fix: multi line\n\nfirst body line\nsecond body line');
    expect(history).toContain('init');
    expect(new Set(history).size).toBe(history.length);
  });
});

describe('i18n', () => {
  it('源码里用到的每段文字都有中文翻译，翻译表里没有多余的条目', () => {
    const keys = collectKeys(path.resolve(__dirname, '..'));
    expect(keys.filter(key => !(key in zhCn))).toEqual([]);
    expect(Object.keys(zhCn).filter(key => !keys.includes(key))).toEqual([]);
  });

  it('按语言翻译并替换占位符', () => {
    setLocale('zh-cn');
    expect(t('Merged {0}', 'develop')).toBe('已合并 develop');
    setLocale('en');
    expect(t('Merged {0}', 'develop')).toBe('Merged develop');
  });
});
