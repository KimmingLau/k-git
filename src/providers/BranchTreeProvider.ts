import * as vscode from 'vscode';
import { GitService } from '../git/GitService';
import { BranchInfo } from '../git/types';

type BranchTreeItem = vscode.TreeItem & { branchInfo?: BranchInfo };

export class BranchTreeProvider implements vscode.TreeDataProvider<BranchNode> {
  private _onDidChangeTreeData = new vscode.EventEmitter<BranchNode | undefined | null | void>();
  readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

  private branches: BranchInfo[] = [];

  constructor(private gitService: GitService) {}

  refresh(): void {
    this._onDidChangeTreeData.fire();
  }

  getTreeItem(element: BranchNode): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: BranchNode): Promise<BranchNode[]> {
    if (!element) {
      // Root level: categories
      try {
        this.branches = await this.gitService.getBranches();
      } catch {
        return [];
      }

      const categories: BranchNode[] = [];

      const localBranches = this.branches.filter(b => !b.isRemote);
      const remoteBranches = this.branches.filter(b => b.isRemote);

      if (localBranches.length > 0) {
        categories.push(new BranchNode('LOCAL BRANCHES', 'category', undefined, vscode.TreeItemCollapsibleState.Expanded));
      }
      if (remoteBranches.length > 0) {
        categories.push(new BranchNode('REMOTE BRANCHES', 'category', undefined, vscode.TreeItemCollapsibleState.Collapsed));
      }

      return categories;
    }

    if (element.contextValue === 'category') {
      const isLocal = element.label === 'LOCAL BRANCHES';
      return this.branches
        .filter(b => isLocal ? !b.isRemote : b.isRemote)
        .map(b => new BranchNode(b.name, 'branch', b, vscode.TreeItemCollapsibleState.None));
    }

    return [];
  }
}

class BranchNode extends vscode.TreeItem {
  constructor(
    label: string,
    public readonly contextValue: string,
    public readonly branchInfo?: BranchInfo,
    collapsibleState = vscode.TreeItemCollapsibleState.None
  ) {
    super(label, collapsibleState);

    if (branchInfo) {
      this.tooltip = `${branchInfo.lastCommitSubject}\n${branchInfo.lastCommitDate}`;
      this.description = this.buildDescription(branchInfo);

      if (branchInfo.isHead) {
        this.iconPath = new vscode.ThemeIcon('git-branch', new vscode.ThemeColor('gitDecoration.addedResourceForeground'));
        this.label = `★ ${branchInfo.name}`;
      } else {
        this.iconPath = new vscode.ThemeIcon('git-branch');
      }
    } else {
      // Category node
      this.iconPath = new vscode.ThemeIcon('folder');
    }
  }

  private buildDescription(branch: BranchInfo): string {
    const parts: string[] = [];
    if (branch.ahead > 0) parts.push(`↑${branch.ahead}`);
    if (branch.behind > 0) parts.push(`↓${branch.behind}`);
    parts.push(branch.lastCommitDate);
    return parts.join(' ');
  }
}
