import { RepositoryManager } from '../git/RepositoryManager';
import { DiffController } from './DiffController';
import { Host } from './host';
import { LogController } from './LogController';
import { MergeController } from './MergeController';
import { RebaseController } from './RebaseController';
import { RefActions } from './RefActions';
import { SidebarController } from './SidebarController';

/** 把五个界面的控制器组装在一起，让它们能互相调用 */
export class App {
  readonly sidebar = new SidebarController(this);
  readonly log = new LogController(this);
  readonly diff = new DiffController(this);
  readonly merge = new MergeController(this);
  readonly rebase = new RebaseController(this);
  readonly refs = new RefActions(this);

  constructor(readonly repos: RepositoryManager, readonly host: Host) {}

  /** 仓库内容变了（提交、切分支等）之后，刷新提交面板、日志和正在显示的 diff */
  async refreshAll(): Promise<void> {
    await Promise.all([this.sidebar.refresh(), this.log.refresh(), this.diff.refresh()]);
  }

  /** 界面风格设置改了之后，让所有打开着的界面换过去 */
  applyUiStyle(): void {
    for (const controller of [this.sidebar, this.log, this.diff, this.merge, this.rebase]) controller.applyUiStyle();
  }
}
