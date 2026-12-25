import { getCurrentBranch } from '../git/branches';
import { getOperation } from '../git/operation';
import { getParent, getRebaseCommits, interactiveRebase, isInCurrentBranch, undoLastCommit } from '../git/rebase';
import { findPlanProblem, planAutosquash, planSquash } from '../git/rebasePlan';
import { Repository } from '../git/RepositoryManager';
import { HistoryAction, RebaseCommit, RebaseStep, WebviewMessage } from '../git/types';
import { t } from '../i18n';
import { Controller } from './Controller';

/** 一次改写历史的范围：base 之后到 HEAD 的提交（base 为空表示从第一个提交开始） */
interface RebaseRange {
  repository: Repository;
  base?: string;
  /** 从旧到新 */
  commits: RebaseCommit[];
}

/** 改写提交历史：Log 右键菜单里的各种操作，以及交互式 Rebase 编辑界面 */
export class RebaseController extends Controller {
  /** 编辑界面里正在编辑的方案 */
  private plan?: RebaseRange & { steps: RebaseStep[]; branch?: string };

  /** 执行 Log 右键菜单里改写历史的操作。hashes 是选中的提交 */
  async run(repository: Repository, action: HistoryAction, hashes: string[]): Promise<void> {
    const { git } = repository;
    const { host } = this.app;
    const current = getOperation(repository);
    if (current) throw new Error(t('Finish or abort the {0} in progress first', current));
    const range = await this.loadRange(repository, hashes);
    const target = range.commits[0];
    const pickAll = range.commits.map((commit): RebaseStep => ({ hash: commit.hash, action: 'pick' }));

    switch (action) {
      // 这两个不改历史，只是帮用户写好提交说明；之后做交互式 Rebase 时会自动排到目标提交后面
      case 'fixup':
      case 'squashInto':
        this.app.sidebar.setCommitMessage(`${action === 'fixup' ? 'fixup' : 'squash'}! ${target.subject}`);
        await host.revealView('sidebar');
        host.info(t('Commit message prepared. Select the changes and commit.'));
        return;
      case 'undoCommit':
        if (range.commits.length !== 1) throw new Error(t('Only the last commit can be undone'));
        if (!range.base) throw new Error(t('The first commit cannot be undone'));
        if (!await this.confirmPushed(range.commits)) return;
        await undoLastCommit(git);
        this.app.sidebar.setCommitMessage(target.message);
        host.info(t('Commit undone. Its changes are in the working tree.'));
        await this.app.refreshAll();
        return;
      case 'reword': {
        const subject = (await host.input({ title: t('Edit Commit Message'), value: target.subject }))?.trim();
        if (!subject || subject === target.subject) return;
        // 输入框只能改第一行，说明的其余部分保持不变
        const message = [subject, ...target.message.split('\n').slice(1)].join('\n');
        pickAll[0] = { hash: target.hash, action: 'reword', message };
        await this.execute(range, pickAll, t('Commit message updated'));
        return;
      }
      case 'drop': {
        const question = hashes.length === 1
          ? t('Drop commit "{0}"? Its changes will be removed from the branch.', target.subject)
          : t('Drop {0} commits? Their changes will be removed from the branch.', hashes.length);
        if (!await host.confirm(question, t('Drop'))) return;
        const steps = pickAll.map((step): RebaseStep => (hashes.includes(step.hash) ? { ...step, action: 'drop' } : step));
        await this.execute(range, steps, hashes.length === 1 ? t('Commit dropped') : t('{0} commits dropped', hashes.length));
        return;
      }
      case 'squash':
        await this.openEditor(range, planSquash(range.commits, hashes));
        return;
      case 'interactiveRebase':
        await this.openEditor(range, planAutosquash(range.commits));
        return;
    }
  }

  async refresh(): Promise<void> {
    if (!this.plan || !this.connected) return;
    const { commits, steps, branch } = this.plan;
    this.send({ type: 'loadRebasePlan', commits, steps, branch });
  }

  protected async handle(message: WebviewMessage): Promise<void> {
    switch (message.type) {
      case 'startRebase':
        if (this.plan && await this.execute(this.plan, message.steps, t('Rebase finished'))) this.closeEditor();
        return;
      case 'closeView':
        this.closeEditor();
        return;
    }
  }

  /** 找出选中提交里最早的那个，读出从它到 HEAD 的所有提交，并确认这段历史可以改写 */
  private async loadRange(repository: Repository, hashes: string[]): Promise<RebaseRange> {
    const { git } = repository;
    const inBranch = await Promise.all(hashes.map(hash => isInCurrentBranch(git, hash)));
    if (inBranch.includes(false)) throw new Error(t('Only commits in the current branch can be changed'));
    // 离 HEAD 最远的就是最早的
    const distances = await Promise.all(hashes.map(hash => git.run(['rev-list', '--count', `${hash}..HEAD`])));
    const oldest = hashes[distances.map(Number).indexOf(Math.max(...distances.map(Number)))];
    const base = await getParent(git, oldest);
    const commits = await getRebaseCommits(git, base);
    if (commits.some(commit => commit.isMerge)) {
      throw new Error(t('There is a merge commit between this commit and the branch tip. History with merges cannot be rewritten here.'));
    }
    return { repository, base, commits };
  }

  private async openEditor(range: RebaseRange, steps: RebaseStep[]): Promise<void> {
    const branch = await getCurrentBranch(range.repository.git);
    this.plan = { ...range, steps, branch };
    await this.app.host.revealView('rebase', t('Rebase: {0}', branch ?? 'HEAD'));
    await this.refresh();
  }

  private closeEditor(): void {
    this.plan = undefined;
    this.app.host.closeView('rebase');
  }

  /** 这些提交里有已经推送过的，先问用户要不要继续 */
  private async confirmPushed(commits: RebaseCommit[]): Promise<boolean> {
    if (!commits.some(commit => commit.pushed)) return true;
    return this.app.host.confirm(
      t('Some of these commits have already been pushed. After changing them you will have to force push. Continue?'),
      t('Rewrite'),
    );
  }

  /**
   * 按步骤改写历史。返回 false 表示没有执行（方案有问题已提示，或用户取消了）。
   * 中途遇到冲突时变基会停下来，由提交面板的提示条接手（解决冲突后继续）。
   */
  private async execute(range: RebaseRange, steps: RebaseStep[], successMessage: string): Promise<boolean> {
    const { host } = this.app;
    const unchanged = steps.length === range.commits.length
      && steps.every((step, index) => step.action === 'pick' && step.hash === range.commits[index].hash);
    if (unchanged) {
      host.info(t('Nothing to change'));
      return true;
    }
    const problem = findPlanProblem(steps);
    if (problem === 'allDropped' && !range.base) throw new Error(t('Dropping every commit of the branch is not possible'));
    if (problem === 'squashFirst') throw new Error(t('The oldest commit cannot be squashed: there is no commit before it to squash into.'));
    if (!await this.confirmPushed(range.commits)) return false;
    try {
      await host.withProgress(t('Rewriting history…'), () => interactiveRebase(range.repository.git, range.base, steps));
      host.info(successMessage);
    } catch (error) {
      // 停在冲突上不算失败：仓库处于"变基进行中"，用户解决冲突后继续即可
      if (getOperation(range.repository) !== 'rebase') throw error;
      host.info(t('Rebase stopped on a conflict. Resolve it in the commit panel, then continue.'));
    } finally {
      await this.app.refreshAll();
    }
    return true;
  }
}
