import * as vscode from 'vscode';
import { AGE_LEVELS, formatAnnotations } from '../controllers/annotations';
import { getBlame, getFileAtRevision } from '../git/blame';
import { Repository, RepositoryManager, toRepoPath } from '../git/RepositoryManager';
import { BlameLine } from '../git/types';
import { t } from '../i18n';

/** 用这个协议打开"文件在某个历史版本时的内容"（只读） */
export const REVISION_SCHEME = 'k-git-revision';

/** 编辑器里的文档对应仓库里的哪个文件；revision 有值表示看的是历史版本 */
export interface FileTarget {
  repository: Repository;
  /** 相对仓库根目录的路径 */
  path: string;
  revision?: string;
}

/** 生成点击后执行某个命令的链接地址（用在悬停提示里） */
function commandLink(command: string, ...args: unknown[]): string {
  return `command:${command}?${encodeURIComponent(JSON.stringify(args))}`;
}

/**
 * 在编辑器每一行前面显示"日期 作者"（Annotate / Git Blame）。
 * 越新的行底色越深；鼠标悬停可以看提交说明，并跳到日志、看这次提交的改动、看更早的版本。
 */
export class Annotator implements vscode.Disposable {
  /** 开着标注的文档 */
  private readonly enabled = new Set<string>();
  /** 每个新旧级别一种底色 */
  private readonly levelStyles: vscode.TextEditorDecorationType[];
  private readonly subscriptions: vscode.Disposable[];
  private refreshTimer?: NodeJS.Timeout;

  constructor(private readonly repos: RepositoryManager) {
    this.levelStyles = Array.from({ length: AGE_LEVELS }, (_, level) => vscode.window.createTextEditorDecorationType({
      before: {
        margin: '0 1.2em 0 0',
        color: new vscode.ThemeColor('editorLineNumber.foreground'),
        // 最新的最深，逐级变浅
        backgroundColor: `rgba(56, 132, 255, ${(0.28 - level * 0.055).toFixed(3)})`,
        fontStyle: 'normal',
        fontWeight: 'normal',
      },
    }));
    this.subscriptions = [
      ...this.levelStyles,
      vscode.workspace.registerTextDocumentContentProvider(REVISION_SCHEME, {
        provideTextDocumentContent: uri => {
          const target = this.resolve(uri);
          return target?.revision ? getFileAtRevision(target.repository.git, target.revision, target.path) : '';
        },
      }),
      // 切换标签页后，新显示出来的编辑器要补上标注
      vscode.window.onDidChangeVisibleTextEditors(editors => {
        for (const editor of editors) {
          if (this.enabled.has(editor.document.uri.toString())) void this.apply(editor);
        }
      }),
      // 内容变了行会错位，停止输入一会儿后重新标注
      vscode.workspace.onDidChangeTextDocument(event => {
        if (!this.enabled.has(event.document.uri.toString())) return;
        clearTimeout(this.refreshTimer);
        this.refreshTimer = setTimeout(() => {
          for (const editor of vscode.window.visibleTextEditors) {
            if (editor.document === event.document) void this.apply(editor);
          }
        }, 600);
      }),
      vscode.workspace.onDidCloseTextDocument(document => this.enabled.delete(document.uri.toString())),
    ];
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    for (const subscription of this.subscriptions) subscription.dispose();
  }

  /** 文档对应仓库里的哪个文件。不在任何仓库里时返回 undefined */
  resolve(uri: vscode.Uri): FileTarget | undefined {
    if (uri.scheme === REVISION_SCHEME) {
      const { repo, ref, path } = JSON.parse(uri.query) as { repo: string; ref: string; path: string };
      const repository = this.repos.get(repo);
      return repository ? { repository, path, revision: ref } : undefined;
    }
    if (uri.scheme !== 'file') return undefined;
    const repository = this.repos.findByFile(uri.fsPath);
    return repository ? { repository, path: toRepoPath(repository, uri.fsPath) } : undefined;
  }

  /** 打开或关闭这个编辑器的标注 */
  async toggle(editor: vscode.TextEditor): Promise<void> {
    const key = editor.document.uri.toString();
    if (this.enabled.delete(key)) {
      for (const visible of vscode.window.visibleTextEditors) {
        if (visible.document === editor.document) this.clear(visible);
      }
      return;
    }
    this.enabled.add(key);
    try {
      await this.apply(editor);
    } catch (error) {
      this.enabled.delete(key);
      throw error;
    }
  }

  /** 打开文件在某个历史版本时的内容，并显示标注 */
  async openRevision(repository: Repository, filePath: string, revision: string): Promise<void> {
    const uri = vscode.Uri.from({
      scheme: REVISION_SCHEME,
      // 路径里带上短提交号，标签页的悬停提示里能看出是哪个版本
      path: `/${revision.slice(0, 7)}/${filePath}`,
      query: JSON.stringify({ repo: repository.id, ref: revision, path: filePath }),
    });
    const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri), { preview: true });
    this.enabled.add(uri.toString());
    await this.apply(editor);
  }

  private clear(editor: vscode.TextEditor): void {
    for (const style of this.levelStyles) editor.setDecorations(style, []);
  }

  private async apply(editor: vscode.TextEditor): Promise<void> {
    const target = this.resolve(editor.document.uri);
    if (!target) throw new Error(t('This file is not in a git repository'));
    // 当前文件按编辑器里的内容来标注，这样没保存的修改也能对上行
    const blame = await getBlame(target.repository.git, target.path,
      target.revision ? { revision: target.revision } : { contents: editor.document.getText() });
    const annotations = formatAnnotations(blame, t('Not committed'));
    const byLevel: vscode.DecorationOptions[][] = this.levelStyles.map(() => []);
    const lineCount = Math.min(annotations.length, editor.document.lineCount);
    for (let line = 0; line < lineCount; line++) {
      byLevel[annotations[line].ageLevel].push({
        range: new vscode.Range(line, 0, line, 0),
        renderOptions: { before: { contentText: annotations[line].text } },
        hoverMessage: this.describe(target, blame[line]),
      });
    }
    this.levelStyles.forEach((style, level) => editor.setDecorations(style, byLevel[level]));
  }

  /** 悬停提示：提交说明、作者和时间，以及几个跳转链接 */
  private describe(target: FileTarget, line: BlameLine): vscode.MarkdownString | undefined {
    if (!line.hash) return undefined;
    const text = new vscode.MarkdownString();
    text.isTrusted = true;
    text.appendText(line.summary);
    text.appendMarkdown(`\n\n\`${line.hash.slice(0, 7)}\` `);
    text.appendText(`${line.author}  ${new Date(line.timestamp * 1000).toLocaleString()}`);
    const links = [
      `[${t('Show in Log')}](${commandLink('git-plus.showCommitInLog', target.repository.id, line.hash)})`,
      `[${t('Show Changes')}](${commandLink('git-plus.showCommitFileDiff', target.repository.id, line.hash, target.path)})`,
    ];
    if (line.previous) {
      links.push(`[${t('Annotate Previous Revision')}](${commandLink('git-plus.annotateRevision', target.repository.id, line.previous.hash, line.previous.path)})`);
    }
    text.appendMarkdown(`\n\n${links.join(' · ')}`);
    return text;
  }
}
