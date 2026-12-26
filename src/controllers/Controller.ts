import { Repository } from '../git/RepositoryManager';
import { ExtensionMessage, MessageEnvelope, UiStyle, WebviewMessage } from '../git/types';
import type { App } from './App';

/** 用户在确认框里点了取消：不算出错，不弹提示，但要让界面知道这次操作没有做 */
export class Cancelled extends Error {}

/** 一个界面对应的控制器：接收界面发来的消息，执行 git 操作，把结果发回界面 */
export abstract class Controller {
  private sink?: (message: ExtensionMessage) => void;

  constructor(protected readonly app: App) {}

  /** 界面打开后调用：告诉控制器怎么把消息发给界面 */
  connect(sink: (message: ExtensionMessage) => void): void {
    this.sink = sink;
  }

  /** 界面关闭后调用 */
  disconnect(): void {
    this.sink = undefined;
  }

  get connected(): boolean {
    return this.sink !== undefined;
  }

  /** 设置里选的界面风格；写了不认识的值时用默认的圆润风 */
  get uiStyle(): UiStyle {
    return this.app.host.setting<string>('uiStyle', 'rounded') === 'capsule' ? 'capsule' : 'rounded';
  }

  /** 让界面换成设置里选的风格 */
  applyUiStyle(): void {
    this.send({ type: 'setUiStyle', style: this.uiStyle });
  }

  /** 处理界面发来的一条消息；出错时统一提示，并告知界面这次请求失败了 */
  async receive(message: WebviewMessage & MessageEnvelope): Promise<void> {
    const repository = (message.repo ? this.app.repos.get(message.repo) : undefined) ?? this.app.repos.active;
    if (!repository) return;
    try {
      if (message.type === 'ready') {
        // 界面加载完成后主动来要数据，这样不会因为界面还没准备好而丢消息
        await this.refresh();
      } else if (message.type === 'selectRepository') {
        // 切换当前仓库：所有界面都跟着换
        this.app.repos.setActive(message.id);
        await this.app.refreshAll();
      } else {
        await this.handle(message, repository);
      }
      this.finishRequest(message, true);
    } catch (error) {
      if (error instanceof Cancelled) {
        this.finishRequest(message, false);
        return;
      }
      const text = error instanceof Error ? error.message : String(error);
      this.app.host.error(text);
      this.send({ type: 'operationResult', success: false, message: text });
      this.finishRequest(message, false, text);
    }
  }

  /** 重新读取数据并发给界面 */
  abstract refresh(): Promise<void>;

  protected abstract handle(message: WebviewMessage, repository: Repository): Promise<void>;

  /** 告诉界面工作区里有哪些仓库、当前是哪个（界面据此显示切换仓库的按钮） */
  protected sendRepositories(): void {
    const { repos } = this.app;
    this.send({
      type: 'loadRepositories',
      repositories: repos.all.map(repository => ({ id: repository.id, name: repository.name })),
      active: repos.active?.id,
    });
  }

  protected send(message: ExtensionMessage): void {
    this.sink?.(message);
  }

  private finishRequest(message: MessageEnvelope, success: boolean, text?: string): void {
    if (message.requestId !== undefined) {
      this.send({ type: 'requestDone', requestId: message.requestId, success, message: text });
    }
  }
}
