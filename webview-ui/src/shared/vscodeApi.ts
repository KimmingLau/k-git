import { WebviewMessage, ExtensionMessage, MessageEnvelope } from './types';

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

// Singleton VSCode API instance
let vscodeApi: VsCodeApi | undefined;

function getVsCodeApi(): VsCodeApi | undefined {
  if (!vscodeApi) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    vscodeApi = (window as any).acquireVsCodeApi?.();
  }
  return vscodeApi;
}

export function postMessage(msg: WebviewMessage & MessageEnvelope): void {
  getVsCodeApi()?.postMessage(msg);
}

let nextRequestId = 1;

/** 发一条消息并等扩展处理完：成功时 resolve，失败时 reject（带错误信息） */
export function request(msg: WebviewMessage): Promise<void> {
  const requestId = nextRequestId++;
  return new Promise((resolve, reject) => {
    const unsubscribe = onMessage(reply => {
      if (reply.type !== 'requestDone' || reply.requestId !== requestId) return;
      unsubscribe();
      if (reply.success) resolve();
      else reject(new Error(reply.message));
    });
    postMessage({ ...msg, requestId });
  });
}

export function onMessage(handler: (msg: ExtensionMessage) => void): () => void {
  const listener = (event: MessageEvent<ExtensionMessage>) => {
    handler(event.data);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}

/** 读取这个页面上次存下的界面状态（面板隐藏再显示后仍然在） */
export function getState<T>(): T | undefined {
  return getVsCodeApi()?.getState() as T | undefined;
}

/** 存下界面状态 */
export function setState<T>(state: T): void {
  getVsCodeApi()?.setState(state);
}
