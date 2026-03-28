import * as vscode from 'vscode';
import { GitService } from '../git/GitService';

/**
 * 为 vscode.diff 提供文件内容。
 * URI 格式: gitplus://<filePath>?ref=STAGED|HEAD|<hash>
 */
export class DiffContentProvider implements vscode.TextDocumentContentProvider {
  static readonly scheme = 'gitplus';

  private readonly _onDidChange = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this._onDidChange.event;

  constructor(private gitService: GitService) {}

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const filePath = decodeURIComponent(uri.path.replace(/^\//, ''));
    const params = new URLSearchParams(uri.query);
    const ref = params.get('ref') ?? 'HEAD';

    try {
      if (ref === 'STAGED') {
        // index 区内容
        return await this.gitService.getFileContentAt('', filePath);
      } else {
        return await this.gitService.getFileContentAt(ref, filePath);
      }
    } catch {
      return '';
    }
  }

  /** 构造 gitplus:// URI */
  static uri(filePath: string, ref: string): vscode.Uri {
    return vscode.Uri.parse(
      `${DiffContentProvider.scheme}:/${encodeURIComponent(filePath)}?ref=${encodeURIComponent(ref)}`
    );
  }
}
