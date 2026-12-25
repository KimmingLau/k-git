import { describe, expect, it } from 'vitest';
import { displayWidth, formatAnnotations } from '../src/controllers/annotations';
import { getBlame, getFileAtRevision } from '../src/git/blame';
import { getLog } from '../src/git/log';
import { BlameLine } from '../src/git/types';
import { sharedScenario, useScenario } from './helpers';

describe('getBlame', () => {
  it('给出每一行最后是哪个提交改的', async () => {
    const { git } = sharedScenario('renames');
    const lines = await getBlame(git, 'docs/new-name.md');
    expect(lines).toHaveLength(5);
    expect(lines.every(line => line.summary === 'init' && line.author === 'Test User')).toBe(true);
    expect(lines[0].hash).toMatch(/^[0-9a-f]{40}$/);
  });

  it('带上"上一个版本"，用来看这次改动之前是谁写的', async () => {
    const { git, repo } = sharedScenario('linear');
    const [line] = await getBlame(git, 'src/app.ts');
    expect(line.summary).toBe('fix: multi line');
    expect(line.previous).toEqual({ hash: repo.git('rev-parse', 'HEAD~1').trim(), path: 'src/app.ts' });
    // 在上一个版本上再看，这一行是更早的提交改的
    const [earlier] = await getBlame(git, 'src/app.ts', { revision: line.previous!.hash });
    expect(earlier.summary).toBe('feat: version 3');
  });

  it('按编辑器里的内容标注：还没提交的行没有提交号', async () => {
    const { git } = sharedScenario('linear');
    const lines = await getBlame(git, 'src/app.ts', { contents: 'export const version = 4;\nconst added = true;\n' });
    expect(lines.map(line => line.hash !== undefined)).toEqual([true, false]);
  });

  it('未跟踪的新文件：所有行都算还没提交', async () => {
    const { git, repo } = useScenario('linear');
    repo.write('new.txt', 'a\nb\n');
    const lines = await getBlame(git, 'new.txt', { contents: 'a\nb\n' });
    expect(lines.map(line => line.hash)).toEqual([undefined, undefined]);
  });

  it('读出文件在某个版本时的内容', async () => {
    const { git } = sharedScenario('linear');
    expect(await getFileAtRevision(git, 'HEAD~1', 'src/app.ts')).toBe('export const version = 3;\n');
  });
});

describe('formatAnnotations', () => {
  const line = (hash: string | undefined, author: string, day: number): BlameLine => ({
    hash, author, timestamp: Date.UTC(2026, 0, day) / 1000, summary: 'subject',
  });

  it('每行是"日期 作者"，宽度对齐；中文按两个字符宽算', () => {
    const annotations = formatAnnotations([line('a', 'Ann', 1), line('b', '刘小明', 2), line(undefined, '', 3)], 'Not committed');
    expect(annotations[0].text).toMatch(/^2026\/01\/01 Ann\s*$/);
    expect(annotations[1].text).toContain('刘小明');
    const widths = annotations.map(annotation => displayWidth(annotation.text));
    expect(new Set(widths).size).toBe(1);
    expect(annotations[2].text.trim()).toBe('Not committed');
  });

  it('越新的提交级别越靠前，同一个提交的行级别相同', () => {
    const annotations = formatAnnotations([line('old', 'A', 1), line('new', 'A', 20), line('old', 'A', 1), line('mid', 'A', 10)], '-');
    expect(annotations[1].ageLevel).toBe(0);
    expect(annotations[0].ageLevel).toBe(annotations[2].ageLevel);
    expect(annotations[0].ageLevel).toBeGreaterThan(annotations[3].ageLevel);
    expect(annotations[3].ageLevel).toBeGreaterThan(annotations[1].ageLevel);
  });

  it('太长的作者名截断', () => {
    const [annotation] = formatAnnotations([line('a', 'A very long author name indeed', 1)], '-');
    expect(displayWidth(annotation.text)).toBeLessThanOrEqual(11 + 16);
    expect(annotation.text).toContain('…');
  });
});

describe('文件历史', () => {
  it('跟着重命名往前追', async () => {
    const { git } = sharedScenario('renames');
    const { commits } = await getLog(git, { path: 'docs/new-name.md', follow: true, maxCount: 10, allBranches: false });
    expect(commits.map(commit => commit.subject)).toEqual(['refactor: rename, delete, add', 'init']);
  });

  it('只看改过某几行的提交', async () => {
    const { git } = sharedScenario('linear');
    const { commits } = await getLog(git, { path: 'src/app.ts', lines: { start: 1, end: 1 }, maxCount: 10, allBranches: false });
    expect(commits.map(commit => commit.subject)).toEqual(['fix: multi line', 'feat: version 3', 'feat: version 2', 'feat: version 1']);
    expect(commits[0].hash).toMatch(/^[0-9a-f]{40}$/);
  });
});
