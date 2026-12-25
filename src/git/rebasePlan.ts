import { RebaseCommit, RebaseStep } from './types';

// 改写历史的方案怎么排：纯计算，不调用 git，界面里也会用到

/** 默认的步骤：每个提交都原样保留 */
function pickAll(commits: RebaseCommit[]): RebaseStep[] {
  return commits.map(commit => ({ hash: commit.hash, action: 'pick' }));
}

/** 把选中的几个提交压缩成一个：最早的那个留在原位，其余的挪到它后面并标成 squash */
export function planSquash(commits: RebaseCommit[], hashes: string[]): RebaseStep[] {
  const selected = commits.filter(commit => hashes.includes(commit.hash));
  const [target, ...others] = selected;
  const steps: RebaseStep[] = [];
  for (const commit of commits) {
    if (others.includes(commit)) continue;
    steps.push({ hash: commit.hash, action: 'pick' });
    if (commit === target) steps.push(...others.map((other): RebaseStep => ({ hash: other.hash, action: 'squash' })));
  }
  return steps;
}

/**
 * 说明以 "fixup! 标题" 或 "squash! 标题" 开头的提交，自动排到它要修正的那个提交后面，
 * 并标成 fixup 或 squash。找不到对应提交的保持不动。
 */
export function planAutosquash(commits: RebaseCommit[]): RebaseStep[] {
  const steps = pickAll(commits);
  for (const commit of commits) {
    const match = commit.subject.match(/^(fixup|squash)! (.+)$/);
    if (!match) continue;
    const target = commits.find(candidate => candidate !== commit && candidate.subject === match[2]);
    if (!target) continue;
    const moved = steps.splice(steps.findIndex(step => step.hash === commit.hash), 1)[0];
    // 排在目标以及已经跟在目标后面的 fixup / squash 之后
    let position = steps.findIndex(step => step.hash === target.hash) + 1;
    while (position < steps.length && (steps[position].action === 'fixup' || steps[position].action === 'squash')) position++;
    steps.splice(position, 0, { ...moved, action: match[1] as 'fixup' | 'squash' });
  }
  return steps;
}

/**
 * 检查步骤有没有做不了的地方：
 * squashFirst 第一个保留的提交是 squash 或 fixup（它前面没有可以并入的提交）；allDropped 所有提交都被删了。
 */
export function findPlanProblem(steps: RebaseStep[]): 'squashFirst' | 'allDropped' | undefined {
  const first = steps.find(step => step.action !== 'drop');
  if (!first) return 'allDropped';
  return first.action === 'squash' || first.action === 'fixup' ? 'squashFirst' : undefined;
}
