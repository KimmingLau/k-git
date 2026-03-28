import simpleGit, { SimpleGit, DefaultLogFields, ListLogLine } from 'simple-git';
import * as vscode from 'vscode';
import * as os from 'os';
import * as fsSync from 'fs';
import * as pathLib from 'path';
import {
  CommitNode, CommitDetail, ChangedFile, BranchInfo,
  StatusFile, FileStatus, MergeConflict
} from './types';
import { GraphLayout } from './GraphLayout';

export class GitService {
  private git: SimpleGit;
  private repoPath: string;

  constructor(repoPath: string) {
    this.repoPath = repoPath;
    this.git = simpleGit(repoPath);
  }

  static async fromWorkspace(): Promise<GitService | null> {
    const workspaceFolders = vscode.workspace.workspaceFolders;
    if (!workspaceFolders?.length) return null;

    const rootPath = workspaceFolders[0].uri.fsPath;
    try {
      const git = simpleGit(rootPath);
      await git.status();
      return new GitService(rootPath);
    } catch {
      return null;
    }
  }

  async getLog(options: {
    branch?: string;
    author?: string;
    search?: string;
    maxCount?: number;
  } = {}): Promise<CommitNode[]> {
    const config = vscode.workspace.getConfiguration('git-plus');
    const maxCount = options.maxCount ?? config.get<number>('maxLogEntries', 1000);
    const showAll = config.get<boolean>('showAllBranches', true);
    const colors = config.get<string[]>('graphColors', [
      '#6f9de8', '#e8a36f', '#6fe8a3', '#e86f9d', '#a36fe8', '#e8e86f'
    ]);

    const args: string[] = [
      `--max-count=${maxCount}`,
      '--format=%H%x00%h%x00%s%x00%an%x00%ae%x00%ci%x00%cr%x00%P%x00%D',
    ];

    if (showAll && !options.branch) {
      args.push('--all');
    } else if (options.branch) {
      args.push(options.branch);
    }

    if (options.author) {
      args.push(`--author=${options.author}`);
    }

    if (options.search) {
      args.push(`--grep=${options.search}`);
    }

    const result = await this.git.raw(['log', ...args]);
    if (!result.trim()) return [];

    const lines = result.trim().split('\n');
    const headHash = await this.getHeadHash();

    const rawCommits = lines.map(line => {
      const parts = line.split('\x00');
      const [hash, shortHash, subject, author, authorEmail, date, dateRelative, parentsStr, refsStr] = parts;
      const parents = parentsStr ? parentsStr.split(' ').filter(Boolean) : [];
      const refs = refsStr ? parseRefs(refsStr) : [];

      return {
        hash,
        shortHash,
        subject,
        author,
        authorEmail,
        date,
        dateRelative,
        parents,
        refs,
        isHead: hash === headHash,
        // Graph placeholders (filled by GraphLayout)
        lane: 0,
        laneColor: colors[0],
        mergeLines: [],
      } as CommitNode;
    });

    return GraphLayout.assignLanes(rawCommits, colors);
  }

  async getCommitDetail(hash: string): Promise<CommitDetail> {
    const [metaResult, diffResult] = await Promise.all([
      this.git.raw(['show', '--format=%H%x00%s%x00%b%x00%an%x00%ae%x00%ci%x00%P', '--no-patch', hash]),
      this.git.raw(['show', '--numstat', '--format=', hash])
    ]);

    const metaLine = metaResult.split('\n')[0];
    const [commitHash, subject, body, author, authorEmail, date, parentsStr] = metaLine.split('\x00');

    const diffLines = diffResult.trim().split('\n').filter(Boolean);
    const files: ChangedFile[] = diffLines.map(line => {
      const parts = line.split('\t');
      const insertions = parseInt(parts[0]) || 0;
      const deletions = parseInt(parts[1]) || 0;
      const filePath = parts[2] || '';
      return {
        path: filePath,
        status: 'modified' as const,
        insertions,
        deletions,
      };
    });

    // Get file statuses
    const statusResult = await this.git.raw([
      'diff-tree', '--no-commit-id', '-r', '--name-status', hash
    ]);
    const statusLines = statusResult.trim().split('\n').filter(Boolean);
    statusLines.forEach(line => {
      const [status, ...paths] = line.split('\t');
      const filePath = paths[paths.length - 1];
      const file = files.find(f => f.path === filePath || f.path.endsWith(filePath));
      if (file) {
        file.status = mapGitStatus(status[0]);
        if (status[0] === 'R' || status[0] === 'C') {
          file.oldPath = paths[0];
          file.path = paths[1];
        }
      }
    });

    const statsResult = await this.git.raw([
      'diff-tree', '--no-commit-id', '-r', '--stat', '--stat-width=1', hash
    ]);
    const statsLine = statsResult.trim().split('\n').pop() || '';
    const statsMatch = statsLine.match(/(\d+) file.*?(\d+) insertion.*?(\d+) deletion/);
    const stats = {
      files: statsMatch ? parseInt(statsMatch[1]) : files.length,
      insertions: statsMatch ? parseInt(statsMatch[2]) : 0,
      deletions: statsMatch ? parseInt(statsMatch[3]) : 0,
    };

    return {
      hash: commitHash,
      subject,
      body: body || '',
      author,
      authorEmail,
      date,
      parents: parentsStr ? parentsStr.split(' ').filter(Boolean) : [],
      files,
      stats,
    };
  }

  async getFileDiff(hash: string, filePath: string): Promise<string> {
    if (hash === 'STAGED') {
      return this.git.raw(['diff', '--cached', '--diff-algorithm=histogram', '-U3', '--', filePath]);
    }
    if (hash === 'UNSTAGED') {
      return this.git.raw(['diff', '--diff-algorithm=histogram', '-U3', '--', filePath]);
    }
    if (hash === 'UNTRACKED') {
      // New untracked file — synthesise a diff showing all lines as added
      const fsp = await import('fs/promises');
      const nodePath = await import('path');
      const fullPath = nodePath.join(this.repoPath, filePath);
      const content = await fsp.readFile(fullPath, 'utf-8').catch(() => '');
      const lines = content.split('\n');
      if (lines[lines.length - 1] === '') lines.pop();
      const addedLines = lines.map(l => `+${l}`).join('\n');
      return `--- /dev/null\n+++ b/${filePath}\n@@ -0,0 +1,${lines.length} @@\n${addedLines}\n`;
    }
    // 历史提交
    return this.git.raw(['show', '--format=', '--diff-algorithm=histogram', '-U3', hash, '--', filePath]);
  }

  /** 获取某个 ref 下文件的原始内容（供 DiffContentProvider 使用）
   *  ref = ''     → index（staged 区）
   *  ref = 'HEAD' → HEAD 提交版本
   *  ref = '<hash>^' → 指定提交的父提交版本
   */
  async getFileContentAt(ref: string, filePath: string): Promise<string> {
    if (ref === '') {
      return this.git.raw(['show', `:${filePath}`]);
    }
    return this.git.raw(['show', `${ref}:${filePath}`]);
  }

  async getStatus(): Promise<StatusFile[]> {
    const result = await this.git.raw(['status', '--porcelain=v1', '-u']);
    const lines = result.split('\n').filter(Boolean);

    return lines.map(line => {
      const index = line[0] as FileStatus;
      const working = line[1] as FileStatus;
      const filePath = line.slice(3).trim();

      return {
        path: filePath,
        staged: index !== ' ' && index !== '?',
        unstaged: working !== ' ',
        index,
        working,
      };
    });
  }

  async getBranches(): Promise<BranchInfo[]> {
    const result = await this.git.raw([
      'for-each-ref',
      '--format=%(refname:short)%00%(HEAD)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(objectname:short)%00%(contents:subject)%00%(creatordate:relative)',
      'refs/heads',
      'refs/remotes',
    ]);

    const lines = result.trim().split('\n').filter(Boolean);
    return lines.map(line => {
      const [name, head, upstream, track, shortHash, subject, dateRelative] = line.split('\x00');
      const isHead = head === '*';
      const isRemote = name.includes('/') && !name.startsWith('HEAD');

      const aheadMatch = track.match(/ahead (\d+)/);
      const behindMatch = track.match(/behind (\d+)/);

      return {
        name,
        isHead,
        isRemote,
        upstream: upstream || undefined,
        ahead: aheadMatch ? parseInt(aheadMatch[1]) : 0,
        behind: behindMatch ? parseInt(behindMatch[1]) : 0,
        lastCommitHash: shortHash,
        lastCommitSubject: subject,
        lastCommitDate: dateRelative,
      };
    });
  }

  async getConflictedFiles(): Promise<string[]> {
    const result = await this.git.raw(['diff', '--name-only', '--diff-filter=U']);
    return result.trim().split('\n').filter(Boolean);
  }

  async getMergeConflict(filePath: string): Promise<MergeConflict> {
    const fs = await import('fs/promises');
    const path = await import('path');
    const fullPath = path.join(this.repoPath, filePath);

    const [content, baseResult] = await Promise.all([
      fs.readFile(fullPath, 'utf-8'),
      this.git.raw(['show', `:1:${filePath}`]).catch(() => ''),
    ]);

    const oursResult = await this.git.raw(['show', `:2:${filePath}`]).catch(() => '');
    const theirsResult = await this.git.raw(['show', `:3:${filePath}`]).catch(() => '');

    return {
      path: filePath,
      ours: oursResult,
      base: baseResult,
      theirs: theirsResult,
    };
  }

  // --- Operations ---

  async checkout(ref: string): Promise<void> {
    await this.git.checkout(ref);
  }

  async createBranch(name: string, from?: string): Promise<void> {
    if (from) {
      await this.git.checkoutBranch(name, from);
    } else {
      await this.git.checkoutLocalBranch(name);
    }
  }

  async deleteBranch(name: string, force = false, remote = false): Promise<void> {
    if (remote) {
      const [remoteName, ...branchParts] = name.split('/');
      await this.git.push(remoteName, `:${branchParts.join('/')}`);
    } else {
      await this.git.raw(['branch', force ? '-D' : '-d', name]);
    }
  }

  async merge(branch: string): Promise<void> {
    await this.git.merge([branch]);
  }

  async rebase(branch: string): Promise<void> {
    await this.git.rebase([branch]);
  }

  async cherryPick(hash: string): Promise<void> {
    await this.git.raw(['cherry-pick', hash]);
  }

  async revert(hash: string): Promise<void> {
    await this.git.raw(['revert', '--no-commit', hash]);
  }

  async stageFile(filePath: string): Promise<void> {
    await this.git.add(filePath);
  }

  async intentToAdd(filePath: string): Promise<void> {
    await this.git.raw(['add', '-N', filePath]);
  }

  async unstageFile(filePath: string, isNew = false): Promise<void> {
    if (isNew) {
      // 新文件：从暂存区移除内容，但保留 intent-to-add，使其留在 Changes 列表
      await this.git.raw(['rm', '--cached', '-f', filePath]);
      await this.git.raw(['add', '-N', filePath]);
    } else {
      await this.git.raw(['reset', 'HEAD', filePath]);
    }
  }

  async stageAll(): Promise<void> {
    await this.git.add('.');
  }

  async unstageAll(): Promise<void> {
    await this.git.raw(['reset', 'HEAD']);
  }

  async commit(message: string, amend = false, signoff = false): Promise<void> {
    const args = ['commit', '-m', message];
    if (amend) args.push('--amend');
    if (signoff) args.push('--signoff');
    await this.git.raw(args);
  }

  async push(remote = 'origin', branch?: string, force = false): Promise<void> {
    const args: string[] = [remote];
    if (branch) args.push(branch);
    if (force) args.push('--force');
    await this.git.push(args as any);
  }

  async pull(remote = 'origin', branch?: string): Promise<void> {
    const args: string[] = [remote];
    if (branch) args.push(branch);
    await this.git.pull(remote, branch);
  }

  async fetch(remote?: string, all = false): Promise<void> {
    if (all) {
      await this.git.raw(['fetch', '--all']);
    } else {
      await this.git.fetch(remote);
    }
  }

  async deleteFile(filePath: string): Promise<void> {
    const fsp = await import('fs/promises');
    const nodePath = await import('path');
    await fsp.unlink(nodePath.join(this.repoPath, filePath));
  }

  async rollbackFile(filePath: string, staged: boolean): Promise<void> {
    if (staged) {
      // 先 unstage，再还原工作区
      await this.git.raw(['reset', 'HEAD', '--', filePath]).catch(() => {});
    }
    await this.git.raw(['checkout', 'HEAD', '--', filePath]);
  }

  async markResolved(filePath: string): Promise<void> {
    await this.git.add(filePath);
  }

  async revertHunkStaged(filePath: string, hunkPatch: string): Promise<void> {
    const tmpFile = pathLib.join(os.tmpdir(), `git-plus-hunk-${Date.now()}.patch`);
    try {
      fsSync.writeFileSync(tmpFile, hunkPatch, 'utf-8');
      await this.git.raw(['apply', '-R', '--cached', tmpFile]);
    } finally {
      try { fsSync.unlinkSync(tmpFile); } catch { /* ignore */ }
    }
  }

  async revertHunkUnstaged(filePath: string, hunkPatch: string): Promise<void> {
    const tmpFile = pathLib.join(os.tmpdir(), `git-plus-hunk-${Date.now()}.patch`);
    try {
      fsSync.writeFileSync(tmpFile, hunkPatch, 'utf-8');
      await this.git.raw(['apply', '-R', tmpFile]);
    } finally {
      try { fsSync.unlinkSync(tmpFile); } catch { /* ignore */ }
    }
  }

  async getLastCommitMessage(): Promise<string> {
    return (await this.git.raw(['log', '-1', '--format=%s'])).trim();
  }

  private async getHeadHash(): Promise<string> {
    return (await this.git.raw(['rev-parse', 'HEAD'])).trim();
  }
}

function parseRefs(refsStr: string): string[] {
  if (!refsStr.trim()) return [];
  return refsStr.split(',').map(r => r.trim()).filter(Boolean);
}

function mapGitStatus(s: string): ChangedFile['status'] {
  switch (s) {
    case 'A': return 'added';
    case 'D': return 'deleted';
    case 'R': return 'renamed';
    case 'C': return 'copied';
    default: return 'modified';
  }
}
