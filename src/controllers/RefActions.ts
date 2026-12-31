import * as fs from 'fs';
import * as path from 'path';
import * as branches from '../git/branches';
import { COMPARE_PREFIX } from '../git/diffContent';
import * as remote from '../git/remote';
import { Repository } from '../git/RepositoryManager';
import * as stash from '../git/stash';
import { BranchAction, BranchInfo, StashInfo, TagInfo } from '../git/types';
import { t } from '../i18n';
import type { App } from './App';

const FAVORITES_KEY = 'favoriteBranches';

export interface RefsSnapshot {
  branches: BranchInfo[];
  tags: TagInfo[];
  stashes: StashInfo[];
  /** 收藏的分支名 */
  favorites: string[];
}

/** 分支、远程、tag、stash 的各种操作：负责问用户、调 git、给出结果提示 */
export class RefActions {
  constructor(private readonly app: App) {}

  async load(repository: Repository): Promise<RefsSnapshot> {
    const [branchList, tags, stashes] = await Promise.all([
      branches.getBranches(repository.git),
      branches.getTags(repository.git),
      stash.getStashes(repository.git),
    ]);
    return { branches: branchList, tags, stashes, favorites: this.favorites(repository) };
  }

  /** 让用户选一个分支或 tag，然后显示某个文件在那个版本和工作区之间的差异 */
  async compareFile(repository: Repository, filePath: string): Promise<void> {
    const { git } = repository;
    const [branchList, tagList] = await Promise.all([branches.getBranches(git), branches.getTags(git)]);
    const ref = await this.app.host.pick(t('Compare {0} with…', path.basename(filePath)), [
      ...branchList.map(branch => ({ id: branch.name, label: branch.name, description: branch.isHead ? t('current branch') : undefined })),
      ...tagList.map(tag => ({ id: tag.name, label: tag.name, description: 'tag' })),
    ]);
    if (ref) await this.app.diff.show(repository, `${COMPARE_PREFIX}${ref}`, filePath, async () => undefined);
  }

  async branch(repository: Repository, action: BranchAction, name: string, isRemote: boolean): Promise<void> {
    const { git } = repository;
    const { host } = this.app;
    const current = await branches.getCurrentBranch(git);
    switch (action) {
      case 'checkout':
        await this.checkout(repository, name, isRemote);
        return;
      case 'newBranch': {
        const newName = (await host.input({ title: t('New branch from {0}', name), prompt: t('Branch name'), placeholder: 'branch-name' }))?.trim();
        if (!newName) return;
        await branches.createBranch(git, newName, name);
        host.info(t('Created and checked out branch {0}', newName));
        return;
      }
      case 'rename': {
        const newName = (await host.input({ title: t('Rename branch {0}', name), prompt: t('Branch name'), value: name }))?.trim();
        if (!newName || newName === name) return;
        await branches.renameBranch(git, name, newName);
        this.renameFavorite(repository, name, newName);
        host.info(t('Renamed {0} to {1}', name, newName));
        return;
      }
      case 'delete':
        await this.deleteBranch(repository, name, isRemote);
        return;
      case 'merge':
        if (!await host.confirm(t('Merge "{0}" into "{1}"?', name, current ?? 'HEAD'), t('Merge'))) return;
        await branches.merge(git, name);
        host.info(t('Merged {0}', name));
        return;
      case 'rebase':
        if (!await host.confirm(t('Rebase "{0}" onto "{1}"?', current ?? 'HEAD', name), t('Rebase'))) return;
        await branches.rebase(git, name);
        host.info(t('Rebased onto {0}', name));
        return;
      case 'checkoutAndRebase':
        if (!current) return;
        if (await this.blockedByWorktree(await branches.getBranches(git), name, t('Cannot check out and rebase {0}: the branch is in use by a worktree', name))) return;
        if (!await host.confirm(t('Check out "{0}" and rebase it onto "{1}"?', name, current), t('Rebase'))) return;
        await branches.rebase(git, current, name);
        host.info(t('Rebased {0} onto {1}', name, current));
        return;
      case 'compare':
        // 列出这个分支有、当前分支没有的提交
        await this.app.log.showBranch(`${current ?? 'HEAD'}..${name}`);
        return;
      case 'diffWithWorkingTree':
        await this.app.log.showComparison(repository, name);
        return;
      case 'push':
        await this.push(repository, name);
        return;
      case 'update':
        await host.withProgress(t('Updating {0}…', name), async () => {
          if (name === current) await remote.pull(git, this.updateMethod());
          else await remote.updateBranch(git, name);
        });
        host.info(t('Updated {0}', name));
        return;
      case 'showLog':
        await this.app.log.showBranch(name);
        return;
      case 'toggleFavorite': {
        const favorites = this.favorites(repository);
        const next = favorites.includes(name) ? favorites.filter(item => item !== name) : [...favorites, name];
        host.setState(`${FAVORITES_KEY}:${repository.id}`, next);
        return;
      }
    }
  }

  async tag(repository: Repository, action: 'checkout' | 'delete' | 'push' | 'deleteRemote', name: string): Promise<void> {
    const { git } = repository;
    const { host } = this.app;
    switch (action) {
      case 'checkout':
        await this.checkout(repository, name, false);
        return;
      case 'delete':
        if (!await host.confirm(t('Delete tag "{0}"?', name), t('Delete'))) return;
        await branches.deleteTag(git, name);
        host.info(t('Deleted {0}', name));
        return;
      case 'push':
        await host.withProgress(t('Pushing…'), () => remote.pushTag(git, name));
        host.info(t('Pushed tag {0}', name));
        return;
      case 'deleteRemote':
        if (!await host.confirm(t('Delete tag "{0}" on the remote?', name), t('Delete'))) return;
        await host.withProgress(t('Deleting remote tag…'), () => remote.deleteRemoteTag(git, name));
        host.info(t('Deleted {0}', name));
        return;
    }
  }

  async stash(repository: Repository, action: 'apply' | 'pop' | 'drop' | 'view' | 'branch', ref: string): Promise<void> {
    const { git } = repository;
    const { host } = this.app;
    switch (action) {
      case 'apply':
        await stash.applyStash(git, ref);
        host.info(t('Applied {0}', ref));
        return;
      case 'pop':
        await stash.popStash(git, ref);
        host.info(t('Applied and dropped {0}', ref));
        return;
      case 'drop':
        if (!await host.confirm(t('Drop {0}? Its changes will be lost.', ref), t('Drop'))) return;
        await stash.dropStash(git, ref);
        return;
      case 'view': {
        // stash 本身是一个提交，在 Log 里按提交号定位到它
        const entry = (await stash.getStashes(git)).find(candidate => candidate.ref === ref);
        if (entry) await this.app.log.showSearch(entry.hash);
        return;
      }
      case 'branch': {
        const name = (await host.input({ title: t('New branch from {0}', ref), prompt: t('Branch name'), placeholder: 'branch-name' }))?.trim();
        if (!name) return;
        await stash.branchFromStash(git, name, ref);
        host.info(t('Created and checked out branch {0}', name));
        return;
      }
    }
  }

  async repo(repository: Repository, action: 'fetch' | 'pull' | 'push' | 'update' | 'stash'): Promise<void> {
    const { git } = repository;
    const { host } = this.app;
    switch (action) {
      case 'fetch':
        await host.withProgress(t('Fetching…'), () => remote.fetchAll(git));
        host.info(t('Fetched'));
        return;
      case 'pull': {
        const method = await host.pick<'merge' | 'rebase'>(t('Pull into the current branch'), [
          { id: 'merge', label: t('Merge'), description: t('Merge the incoming commits into your branch') },
          { id: 'rebase', label: t('Rebase'), description: t('Replay your commits on top of the incoming ones') },
        ]);
        if (!method) return;
        await host.withProgress(t('Pulling…'), () => remote.pull(git, method));
        host.info(t('Pulled'));
        return;
      }
      case 'push':
        await this.push(repository);
        return;
      case 'update':
        // 更新项目：获取所有远程的更新，再按设置的方式更新当前分支
        await host.withProgress(t('Updating project…'), async () => {
          await remote.fetchAll(git);
          await remote.pull(git, this.updateMethod());
        });
        host.info(t('Project updated'));
        return;
      case 'stash': {
        const message = await host.input({ title: t('Stash Changes'), prompt: t('Message (optional)') });
        if (message === undefined) return;
        await stash.stashChanges(git, message.trim());
        host.info(t('Changes stashed'));
        return;
      }
    }
  }

  /** 推送前先告诉用户会推什么、推到哪，再让用户选推送方式。返回是否真的推了 */
  async push(repository: Repository, branchName?: string): Promise<boolean> {
    const { git } = repository;
    const { host } = this.app;
    const plan = await remote.planPush(git, branchName);
    const target = `${plan.remote}/${plan.remoteBranch}`;
    if (plan.commits.length === 0 && !plan.isNewBranch && plan.behind === 0) {
      host.info(t('{0} is already up to date', target));
      return false;
    }
    const preview = plan.commits.slice(0, 3).join(' · ') + (plan.commits.length > 3 ? ' …' : '');
    const items: Array<{ id: 'push' | 'tags' | 'force'; label: string; description?: string }> = [
      {
        id: 'push', label: t('Push'),
        description: plan.behind > 0 ? t('The remote has {0} commits you do not have; this push will be rejected', plan.behind) : preview,
      },
      { id: 'tags', label: t('Push with Tags') },
    ];
    // 受保护的分支不提供强推，避免误覆盖
    if (!plan.isNewBranch && !host.setting<string[]>('protectedBranches', ['main', 'master']).includes(plan.remoteBranch)) {
      items.push({ id: 'force', label: t('Force Push'), description: t('Overwrite the remote branch, unless someone pushed after your last fetch') });
    }
    const title = plan.isNewBranch
      ? t('Push {0} commits to new branch {1}', plan.commits.length, target)
      : t('Push {0} commits to {1}', plan.commits.length, target);
    const choice = await host.pick(title, items);
    if (!choice) return false;
    await host.withProgress(t('Pushing…'), () => remote.push(git, plan, { force: choice === 'force', tags: choice === 'tags' }));
    host.info(plan.isNewBranch ? t('Pushed; now tracking {0}', target) : t('Pushed'));
    return true;
  }

  /** 切换分支。本地改动会被覆盖时，让用户选"带着改动切过去"还是"丢弃改动" */
  private async checkout(repository: Repository, name: string, isRemote: boolean): Promise<void> {
    const { git } = repository;
    const { host } = this.app;
    const branchList = await branches.getBranches(git);
    const localName = isRemote ? branches.toLocalName(name) : name;
    if (await this.blockedByWorktree(branchList, localName, t('Cannot check out {0}: the branch is in use by a worktree', localName))) return;
    const run = async (): Promise<string> => {
      if (!isRemote) {
        await branches.checkout(git, name);
        return name;
      }
      const locals = branchList.filter(branch => !branch.isRemote).map(branch => branch.name);
      return branches.checkoutRemoteBranch(git, name, locals);
    };
    try {
      host.info(t('Checked out {0}', await run()));
    } catch (error) {
      if (!/would be overwritten/i.test(String(error))) throw error;
      const choice = await host.pick<'smart' | 'force'>(t('Your local changes would be overwritten by checking out {0}', name), [
        { id: 'smart', label: t('Smart Checkout'), description: t('Stash your changes, check out, then put them back') },
        { id: 'force', label: t('Force Checkout'), description: t('Discard your local changes') },
      ]);
      if (choice === 'smart') {
        await stash.stashChanges(git, 'K-Git smart checkout');
        const checkedOut = await run();
        try {
          await stash.popStash(git, 'stash@{0}');
        } catch {
          // 改动和新分支的内容冲突：git 会把冲突标记写进文件，并保留那条 stash
          host.error(t('Checked out {0}, but your changes conflict with it. Resolve the conflicts in the commit panel. Your original changes are still in the stash list.', checkedOut));
          return;
        }
        host.info(t('Checked out {0}', checkedOut));
      } else if (choice === 'force') {
        if (!await host.confirm(t('Discard all local changes and check out {0}?', name), t('Discard and Checkout'))) return;
        if (isRemote) {
          await branches.forceCheckout(git, 'HEAD');
          host.info(t('Checked out {0}', await run()));
        } else {
          await branches.forceCheckout(git, name);
          host.info(t('Checked out {0}', name));
        }
      }
    }
  }

  /**
   * 一个分支同时只能在一个 worktree 里检出。被别的 worktree 占用时说明原因，并让用户选择打开那个 worktree。
   * reason 是给用户看的原因。返回 true 表示被占用，不要再往下做。
   */
  private async blockedByWorktree(branchList: BranchInfo[], localName: string, reason: string): Promise<boolean> {
    const { host } = this.app;
    const folder = branchList.find(branch => !branch.isRemote && branch.name === localName)?.worktreePath;
    if (!folder) return false;
    if (!fs.existsSync(folder)) {
      host.error(t('{0}, but its folder {1} no longer exists. Run "git worktree prune", then try again.', reason, folder));
    } else if (await host.confirm(reason, t('Open Worktree in New Window'), t('Worktree folder: {0}', folder))) {
      await host.openFolder(folder);
    }
    return true;
  }

  /** 删除分支。本地分支有没合并的提交时再确认一次才强制删除 */
  private async deleteBranch(repository: Repository, name: string, isRemote: boolean): Promise<void> {
    const { git } = repository;
    const { host } = this.app;
    if (isRemote) {
      if (!await host.confirm(t('Delete branch "{0}" on the remote?', name), t('Delete'))) return;
      await host.withProgress(t('Deleting remote branch…'), () => branches.deleteRemoteBranch(git, name));
    } else {
      if (!await host.confirm(t('Delete branch "{0}"?', name), t('Delete'))) return;
      try {
        await branches.deleteBranch(git, name);
      } catch (error) {
        if (!/not fully merged/i.test(String(error))) throw error;
        if (!await host.confirm(t('"{0}" has commits that are not merged anywhere. Delete it anyway? Those commits will be lost.', name), t('Delete Anyway'))) return;
        await branches.deleteBranch(git, name, true);
      }
    }
    host.info(t('Deleted {0}', name));
  }

  private updateMethod(): 'merge' | 'rebase' {
    return this.app.host.setting<'merge' | 'rebase'>('updateMethod', 'merge');
  }

  private favorites(repository: Repository): string[] {
    return this.app.host.getState<string[]>(`${FAVORITES_KEY}:${repository.id}`, []);
  }

  private renameFavorite(repository: Repository, oldName: string, newName: string): void {
    const favorites = this.favorites(repository);
    if (!favorites.includes(oldName)) return;
    this.app.host.setState(`${FAVORITES_KEY}:${repository.id}`, favorites.map(item => (item === oldName ? newName : item)));
  }
}
