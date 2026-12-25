import { spawn } from 'child_process';

/** git 命令执行失败时抛出，带上命令参数和 git 的错误输出 */
export class GitError extends Error {
  constructor(
    message: string,
    readonly args: string[],
    readonly exitCode: number | null,
    readonly stderr: string,
  ) {
    super(message);
    this.name = 'GitError';
  }
}

export interface RunOptions {
  /** 额外的环境变量，例如 GIT_INDEX_FILE */
  env?: Record<string, string>;
  /** 写入 git 标准输入的内容 */
  input?: string | Buffer;
  /** 用来中途取消命令 */
  signal?: AbortSignal;
  /** 退出码非 0 也当作成功返回输出（有些命令用退出码表示"有差异"而不是出错） */
  ignoreExitCode?: boolean;
}

/** 在一个仓库目录里执行 git 命令 */
export class GitRunner {
  private writeQueue: Promise<unknown> = Promise.resolve();

  constructor(readonly cwd: string) {}

  /** 执行 git 命令，返回标准输出文本 */
  async run(args: string[], options: RunOptions = {}): Promise<string> {
    return (await this.runBuffer(args, options)).toString('utf8');
  }

  /** 执行 git 命令，返回原始字节（读文件内容时用，不破坏编码和换行） */
  runBuffer(args: string[], options: RunOptions = {}): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const child = spawn('git', ['-c', 'core.quotepath=false', ...args], {
        cwd: this.cwd,
        // 不让 git 在终端里等待输入用户名密码，否则命令会一直卡住
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...options.env },
        signal: options.signal,
        windowsHide: true,
      });
      const stdout: Buffer[] = [];
      const stderr: Buffer[] = [];
      child.stdout.on('data', chunk => stdout.push(chunk));
      child.stderr.on('data', chunk => stderr.push(chunk));
      child.on('error', error => reject(new GitError(error.message, args, null, '')));
      child.on('close', code => {
        if (code === 0 || options.ignoreExitCode) {
          resolve(Buffer.concat(stdout));
          return;
        }
        const errorText = Buffer.concat(stderr).toString('utf8').trim();
        // 合并冲突之类的说明 git 写在标准输出里，标准错误是空的
        const outputText = Buffer.concat(stdout).toString('utf8').trim();
        reject(new GitError(errorText || outputText || `git ${args[0]} exited with code ${code}`, args, code, errorText));
      });
      child.stdin.end(options.input);
    });
  }

  /** 执行命令，失败时返回 undefined 而不是抛错（用于"查一下有没有"的场景） */
  async tryRun(args: string[], options: RunOptions = {}): Promise<string | undefined> {
    try {
      return await this.run(args, options);
    } catch {
      return undefined;
    }
  }

  /** 让会修改仓库的操作排队执行，避免两个写命令同时抢 index.lock */
  write<T>(task: () => Promise<T>): Promise<T> {
    const result = this.writeQueue.then(task, task);
    this.writeQueue = result.catch(() => undefined);
    return result;
  }
}
