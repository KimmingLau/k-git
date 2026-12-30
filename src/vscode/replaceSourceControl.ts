import * as vscode from 'vscode';
import { t } from '../i18n';

/** 底部面板里用来放“源代码管理”的标签页（package.json 里的 k-git-scm）。里面没有视图时编辑器不显示它 */
const SOURCE_CONTROL_PANEL = 'workbench.view.extension.k-git-scm';
const BUILT_IN_VIEWS = ['workbench.scm', 'workbench.scm.repositories', 'workbench.scm.history'];
/** Cursor 放在“源代码管理”里的 Agent Review */
const AGENT_REVIEW_VIEW = 'bugbot';
/**
 * 已经问过用户，不用再问。
 * 0.2.5 及更早的版本记在 sourceControlReplaced 里。后来底部面板改了 ID，以前移过去的视图会回到左侧，所以换个名字再问一次。
 */
const DONE_KEY = 'sourceControlMoveAsked';

/**
 * 第一次启动时，问用户要不要把左侧“源代码管理”里的视图都移到底部面板。它空了以后，编辑器会自动去掉它的图标。
 * 只问一次：用户拒绝，或者之后自己移回来，都不会再打扰。没回答就关掉窗口的，下次启动再问。
 * @param revealKGit 移动视图会打开底部的源代码管理，移完后用它切回 K-Git 的界面
 */
export async function replaceSourceControl(state: vscode.Memento, revealKGit: () => Promise<void>): Promise<void> {
  if (state.get(DONE_KEY)) return;
  const isCursor = vscode.env.appName.includes('Cursor');
  // 用户看提示的同时就开始等，点了“移动”以后不用再从头等
  const agentReviewReady = isCursor ? waitForView(AGENT_REVIEW_VIEW, 30_000) : undefined;

  const move = t('Move');
  const answer = await vscode.window.showInformationMessage(
    `K-Git: ${t('Move the built-in Source Control to the bottom panel, so that K-Git is the only Git icon in the side bar? "View: Reset View Locations" brings it back.')}`,
    move,
    t('No Thanks'),
  );
  await state.update(DONE_KEY, true);
  if (answer !== move) return;

  await agentReviewReady;
  await vscode.commands.executeCommand('vscode.moveViews', {
    viewIds: [...BUILT_IN_VIEWS, AGENT_REVIEW_VIEW, ...viewsAddedByExtensions()],
    destinationId: SOURCE_CONTROL_PANEL,
  });
  await revealKGit();

  // Cursor 默认不固定扩展的图标，也没有提供固定图标的命令，只能请用户自己点
  if (isCursor) {
    vscode.window.showInformationMessage(`K-Git: ${t('Source Control moved to the bottom panel. To keep K-Git in the side bar, right-click its icon and choose "Keep \'K-Git\'".')}`);
  }
}

/** 其他扩展（例如 GitLens）放在“源代码管理”里的视图 */
function viewsAddedByExtensions(): string[] {
  return vscode.extensions.all.flatMap(extension => {
    const views: { id: string }[] = extension.packageJSON.contributes?.views?.scm ?? [];
    return views.map(view => view.id);
  });
}

/**
 * 等某个视图出现，超时就不等了。
 * Agent Review 要等 Cursor 登录后才出现，移得太早会漏掉它，图标就去不掉。
 */
async function waitForView(viewId: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  // 每个视图都带一个“重置位置”命令，命令存在就说明视图已经出现
  while (!(await vscode.commands.getCommands()).includes(`${viewId}.resetViewLocation`) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
}
