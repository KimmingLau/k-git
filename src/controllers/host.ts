/** 插件的五个界面 */
export type ViewName = 'sidebar' | 'log' | 'diff' | 'merge' | 'rebase';

export interface PickItem<T extends string> {
  id: T;
  label: string;
  description?: string;
}

export interface InputOptions {
  title: string;
  prompt?: string;
  placeholder?: string;
  value?: string;
}

/**
 * 控制器需要宿主环境提供的能力：弹提示、要输入、打开文件、显示界面。
 * VSCode 里由 VscodeHost 实现；浏览器测试台里由测试台自己实现。
 * 控制器只依赖这个接口，所以不启动 VSCode 也能跑。
 */
export interface Host {
  info(message: string): void;
  error(message: string): void;
  /** 弹确认框，用户点了确认按钮返回 true。detail 是标题下面的补充说明 */
  confirm(message: string, confirmLabel: string, detail?: string): Promise<boolean>;
  /** 让用户输入一行文字，取消返回 undefined */
  input(options: InputOptions): Promise<string | undefined>;
  /** 让用户从列表里选一项，取消返回 undefined */
  pick<T extends string>(title: string, items: PickItem<T>[]): Promise<T | undefined>;
  /** 执行耗时任务期间显示进度提示 */
  withProgress<T>(title: string, task: () => Promise<T>): Promise<T>;
  /** 在编辑器里打开文件，可定位到某一行（从 1 开始） */
  openFile(absolutePath: string, line?: number): Promise<void>;
  /** 在新窗口打开一个目录 */
  openFolder(folderPath: string): Promise<void>;
  /** 读取插件设置项 */
  setting<T>(key: string, fallback: T): T;
  /** 读取按工作区长期保存的小数据（例如收藏的分支） */
  getState<T>(key: string, fallback: T): T;
  /** 保存按工作区长期记住的小数据 */
  setState(key: string, value: unknown): void;
  /** 把某个界面显示出来；diff、merge、rebase 界面可以带标题。keepFocus 为 true 时键盘焦点留在原来的界面（只对 diff、merge、rebase 有效） */
  revealView(view: ViewName, title?: string, keepFocus?: boolean): Promise<void>;
  /** 关闭 diff、merge、rebase 界面，或 Git Log 的独立窗口 */
  closeView(view: ViewName): void;
}
