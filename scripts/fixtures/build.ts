import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** 一个测试用的 git 仓库，提供写文件、执行 git、提交的快捷方法 */
export class FixtureRepo {
  private commitCount = 0;

  constructor(readonly root: string) {}

  /** 执行 git 命令并返回输出；提交时间固定递增，保证每次生成的仓库一致 */
  git(...args: string[]): string {
    const date = `2026-01-01T00:${String(Math.floor(this.commitCount / 60)).padStart(2, '0')}:${String(this.commitCount % 60).padStart(2, '0')}Z`;
    return execFileSync('git', args, {
      cwd: this.root,
      encoding: 'utf8',
      env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  /** 和 git() 一样，但命令失败不抛错（用来制造冲突状态） */
  gitAllowFail(...args: string[]): void {
    try {
      this.git(...args);
    } catch {
      // 预期中的失败，例如 merge 产生冲突
    }
  }

  write(relativePath: string, content: string | Buffer): void {
    const fullPath = path.join(this.root, relativePath);
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, content);
  }

  read(relativePath: string): string {
    return fs.readFileSync(path.join(this.root, relativePath), 'utf8');
  }

  remove(relativePath: string): void {
    fs.rmSync(path.join(this.root, relativePath));
  }

  /** 把当前所有改动提交，返回提交 hash */
  commit(message: string): string {
    this.commitCount++;
    this.git('add', '-A');
    this.git('commit', '--allow-empty', '-m', message);
    return this.git('rev-parse', 'HEAD').trim();
  }
}

/** 在指定目录新建一个空仓库（目录已存在会先清空） */
export function initRepo(root: string): FixtureRepo {
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });
  const repo = new FixtureRepo(root);
  repo.git('init', '-b', 'main');
  repo.git('config', 'user.name', 'Test User');
  repo.git('config', 'user.email', 'test@example.com');
  repo.git('config', 'core.autocrlf', 'false');
  repo.git('config', 'commit.gpgsign', 'false');
  return repo;
}

/** 在系统临时目录下新建一个用完即弃的目录 */
export function makeTempDir(prefix = 'kgit-fixture-'): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

/** 截图用的虚构作者 */
const SHOWCASE_AUTHORS = {
  alice: 'Alice Chen <alice@example.com>',
  ben: 'Ben Carter <ben@example.com>',
  maya: 'Maya Singh <maya@example.com>',
};

/** 截图用的购物车代码。每个选项对应一处改动，方便拼出各种版本 */
function cartSource(options: { discount?: string; rounding?: string; shipping?: string; emptyCheck?: boolean } = {}): string {
  return [
    "import { CartItem } from './item';", '',
    '/** Price of all items, before shipping. */',
    'export function subtotal(items: CartItem[]): number {',
    ...(options.emptyCheck ? ['  if (items.length === 0) return 0;'] : []),
    '  return items.reduce((sum, item) => sum + item.price * item.quantity, 0);', '}', '',
    '/** Shipping is free for larger orders. */',
    'export function shipping(amount: number): number {',
    options.shipping ?? '  return amount >= 50 ? 0 : 4.9;', '}', '',
    'export function roundPrice(value: number): number {',
    options.rounding ?? '  return Math.round(value * 100) / 100;', '}', '',
    '/** What the customer pays. */',
    'export function total(items: CartItem[]): number {',
    '  const amount = subtotal(items);',
    options.discount ?? '  return roundPrice(amount + shipping(amount));', '}', '',
  ].join('\n');
}

/** 截图用的书店项目：有几条已合并的分支、Tag 和远程，作者和时间各不相同 */
function showcaseHistory(root: string): { repo: FixtureRepo; commit: (author: keyof typeof SHOWCASE_AUTHORS, message: string) => void } {
  const repo = initRepo(root);
  let time = Date.UTC(2026, 11, 1, 1, 12);
  const run = (author: keyof typeof SHOWCASE_AUTHORS, ...args: string[]) => {
    time += (3 + (time / 60000) % 11) * 3600_000;
    const [, name, email] = /^(.*) <(.*)>$/.exec(SHOWCASE_AUTHORS[author]) ?? [];
    const date = new Date(time).toISOString();
    execFileSync('git', args, {
      cwd: root, stdio: 'ignore',
      env: { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
    });
  };
  const commit = (author: keyof typeof SHOWCASE_AUTHORS, message: string) => {
    repo.git('add', '-A');
    run(author, 'commit', '--allow-empty', '-m', message);
  };
  const merge = (branch: string, author: keyof typeof SHOWCASE_AUTHORS) => run(author, 'merge', '--no-ff', branch, '-m', `Merge branch '${branch}'`);

  repo.write('README.md', '# Bookshop\n\nA small online bookshop.\n');
  repo.write('src/catalog/book.ts', 'export interface Book {\n  id: string;\n  title: string;\n  price: number;\n}\n');
  commit('alice', 'Set up the project');
  repo.write('src/catalog/list.ts', "import { Book } from './book';\n\nexport function sortByTitle(books: Book[]): Book[] {\n  return [...books].sort((a, b) => a.title.localeCompare(b.title));\n}\n");
  commit('alice', 'List books by title');

  repo.git('checkout', '-b', 'feature/search');
  repo.write('src/search/query.ts', 'export function normalize(text: string): string {\n  return text.trim().toLowerCase();\n}\n');
  commit('maya', 'Add search query parsing');
  repo.git('checkout', '-b', 'feature/cart', 'main');
  repo.write('src/cart/item.ts', 'export interface CartItem {\n  bookId: string;\n  price: number;\n  quantity: number;\n}\n');
  commit('ben', 'Add cart items');
  repo.git('checkout', 'feature/search');
  repo.write('src/search/match.ts', "import { normalize } from './query';\n\nexport function matches(title: string, query: string): boolean {\n  return normalize(title).includes(normalize(query));\n}\n");
  commit('maya', 'Match titles while typing');
  repo.git('checkout', 'feature/cart');
  repo.write('src/cart/total.ts', cartSource());
  commit('ben', 'Calculate the cart total');
  repo.git('checkout', 'main');
  merge('feature/search', 'alice');
  repo.git('tag', 'v1.0.0');
  repo.git('checkout', 'feature/cart');
  repo.write('src/cart/storage.ts', "export const CART_KEY = 'bookshop.cart';\n");
  commit('ben', 'Keep the cart between visits');
  repo.git('checkout', '-b', 'fix/empty-query', 'main');
  repo.write('src/search/match.ts', "import { normalize } from './query';\n\nexport function matches(title: string, query: string): boolean {\n  if (!query.trim()) return true;\n  return normalize(title).includes(normalize(query));\n}\n");
  commit('maya', 'Show all books when the query is empty');
  repo.git('checkout', 'main');
  merge('feature/cart', 'alice');
  merge('fix/empty-query', 'maya');
  repo.git('tag', 'v1.1.0');

  const remoteRoot = `${root}-origin.git`;
  fs.rmSync(remoteRoot, { recursive: true, force: true });
  execFileSync('git', ['init', '--bare', '-b', 'main', remoteRoot], { stdio: 'ignore' });
  repo.git('remote', 'add', 'origin', remoteRoot);
  repo.git('push', '-u', 'origin', 'main', 'feature/search', 'feature/cart', '--tags');
  repo.git('branch', '-D', 'fix/empty-query');
  return { repo, commit };
}

/** 各种场景的测试仓库。每个函数接收一个目录，返回建好的仓库 */
export const scenarios = {
  /** 没有任何提交的新仓库 */
  empty(root: string): FixtureRepo {
    return initRepo(root);
  },

  /** 一条直线的 5 个提交，其中一个提交说明有多行 */
  linear(root: string): FixtureRepo {
    const repo = initRepo(root);
    repo.write('README.md', '# demo\n');
    repo.commit('init');
    for (let index = 1; index <= 3; index++) {
      repo.write('src/app.ts', `export const version = ${index};\n`);
      repo.commit(`feat: version ${index}`);
    }
    repo.write('src/app.ts', 'export const version = 4;\n');
    repo.commit('fix: multi line\n\nfirst body line\nsecond body line');
    return repo;
  },

  /** 有分叉、合并、带斜杠的本地分支、tag，并配了一个远程仓库 origin */
  branchy(root: string): FixtureRepo {
    const repo = scenarios.linear(root);
    repo.git('checkout', '-b', 'feature/login');
    repo.write('src/login.ts', 'export function login() {}\n');
    repo.commit('feat: login');
    repo.write('src/login.ts', 'export function login() { return true; }\n');
    repo.commit('feat: login returns true');
    repo.git('checkout', 'main');
    repo.write('src/app.ts', 'export const version = 5;\n');
    repo.commit('feat: version 5');
    repo.git('merge', '--no-ff', 'feature/login', '-m', "Merge branch 'feature/login'");
    repo.git('tag', 'v1.0.0');
    repo.git('checkout', '-b', 'develop');
    repo.write('src/dev.ts', 'export const dev = true;\n');
    repo.commit('chore: dev flag');
    repo.git('checkout', 'main');

    const remoteRoot = `${root}-origin.git`;
    fs.rmSync(remoteRoot, { recursive: true, force: true });
    execFileSync('git', ['init', '--bare', '-b', 'main', remoteRoot], { stdio: 'ignore' });
    repo.git('remote', 'add', 'origin', remoteRoot);
    repo.git('push', '-u', 'origin', 'main', 'develop', 'feature/login', '--tags');
    // 本地 main 比远程多一个提交，用来测 ahead 计数
    repo.write('src/app.ts', 'export const version = 6;\n');
    repo.commit('feat: version 6 (not pushed)');
    return repo;
  },

  /** feature/login 分支被另一个 worktree（目录 <root>-worktree）占用 */
  worktree(root: string): FixtureRepo {
    const repo = scenarios.branchy(root);
    const worktreeRoot = `${root}-worktree`;
    fs.rmSync(worktreeRoot, { recursive: true, force: true });
    repo.git('worktree', 'add', worktreeRoot, 'feature/login');
    return repo;
  },

  /** 手工试用的仓库：有分支、合并、远程，工作区里还有各种没提交的改动 */
  playground(root: string): FixtureRepo {
    const repo = scenarios.branchy(root);
    repo.write('src/app.ts', 'export const version = 7;\nexport const name = "playground";\n');
    repo.write('src/login.ts', 'export function login(user: string) {\n  return user.length > 0;\n}\n');
    repo.write('docs/说明 文档.md', '# 说明\n\n未跟踪的中文文件\n');
    repo.write('notes.txt', 'untracked note\n');
    repo.remove('README.md');
    repo.write('staged-new.ts', 'export const staged = true;\n');
    repo.git('add', 'staged-new.ts');
    return repo;
  },

  /** 含重命名、新增、删除的提交 */
  renames(root: string): FixtureRepo {
    const repo = initRepo(root);
    repo.write('docs/old-name.md', 'line 1\nline 2\nline 3\nline 4\nline 5\n');
    repo.write('to-delete.txt', 'bye\n');
    repo.commit('init');
    repo.git('mv', 'docs/old-name.md', 'docs/new-name.md');
    repo.remove('to-delete.txt');
    repo.write('added.txt', 'hello\n');
    repo.commit('refactor: rename, delete, add');
    return repo;
  },

  /** 工作区里有各种状态的改动：中文名、带空格的路径、已暂存的重命名、未跟踪文件 */
  dirty(root: string): FixtureRepo {
    const repo = initRepo(root);
    repo.write('src/main.ts', 'const a = 1;\nconst b = 2;\nconst c = 3;\n');
    repo.write('docs/说明 文档.md', '第一行\n');
    repo.write('will rename.txt', 'rename me\nline 2\nline 3\n');
    repo.write('will-delete.txt', 'delete me\n');
    repo.commit('init');
    repo.write('src/main.ts', 'const a = 1;\nconst b = 20;\nconst c = 3;\nconst d = 4;\n');
    repo.write('docs/说明 文档.md', '第一行\n第二行\n');
    repo.git('mv', 'will rename.txt', 'was renamed.txt');
    repo.remove('will-delete.txt');
    repo.write('new dir/新文件.txt', 'untracked\n');
    repo.write('staged-new.txt', 'staged\n');
    repo.git('add', 'staged-new.txt');
    return repo;
  },

  /** 文件用 CRLF 换行 */
  crlf(root: string): FixtureRepo {
    const repo = initRepo(root);
    repo.write('windows.txt', 'line 1\r\nline 2\r\nline 3\r\n');
    repo.commit('init crlf');
    repo.write('windows.txt', 'line 1\r\nline two\r\nline 3\r\n');
    return repo;
  },

  /** 合并进行到一半，有两个冲突文件 */
  conflict(root: string): FixtureRepo {
    const repo = initRepo(root);
    repo.write('a.txt', 'one\ntwo\nthree\n\nfour\nfive\nsix\n');
    repo.write('b.txt', 'alpha\r\nbeta\r\ngamma\r\n');
    repo.commit('init');
    repo.git('checkout', '-b', 'feature/theirs');
    repo.write('a.txt', 'one\nTWO theirs\nthree\n\nfour\nFIVE theirs\nsix\n');
    repo.write('b.txt', 'alpha\r\nBETA theirs\r\ngamma\r\n');
    repo.commit('theirs change');
    repo.git('checkout', 'main');
    repo.write('a.txt', 'one\nTWO ours\nthree\n\nfour\nFIVE ours\nsix\n');
    repo.write('b.txt', 'alpha\r\nBETA ours\r\ngamma\r\n');
    repo.commit('ours change');
    repo.gitAllowFail('merge', 'feature/theirs');
    return repo;
  },

  /** 合并进行到一半：同一个文件里有只在一边改的地方、两边改得一样的地方，还有一处真正的冲突 */
  mergeMixed(root: string): FixtureRepo {
    const calculator = (options: { header?: string; subtract: string; multiply: string; version: number }) => [
      ...(options.header ? [options.header] : []),
      'export function add(a: number, b: number) {', '  return a + b;', '}', '',
      'export function subtract(a: number, b: number) {', options.subtract, '}', '',
      'export function multiply(a: number, b: number) {', options.multiply, '}', '',
      'export function divide(a: number, b: number) {', '  return a / b;', '}', '',
      `export const version = ${options.version};`, '',
    ].join('\n');
    const repo = initRepo(root);
    repo.write('src/calc.ts', calculator({ subtract: '  return a - b;', multiply: '  return a * b;', version: 1 }));
    repo.commit('init');
    repo.git('checkout', '-b', 'feature/theirs');
    repo.write('src/calc.ts', calculator({ subtract: '  return a - b; // checked', multiply: '  return b * a;', version: 2 }));
    repo.commit('theirs change');
    repo.git('checkout', 'main');
    repo.write('src/calc.ts', calculator({ header: '// calculator', subtract: '  return a - b;', multiply: '  return Math.imul(a, b);', version: 2 }));
    repo.commit('ours change');
    repo.gitAllowFail('merge', 'feature/theirs');
    return repo;
  },

  /** 合并进行到一半：一个 120 行的文件里有三处冲突，另外一边加了几行、一边删了几行。用来试滚动和跳转 */
  mergeLong(root: string): FixtureRepo {
    const content = (edit: (lines: string[]) => void) => {
      const lines = Array.from({ length: 120 }, (_, index) => `line ${index + 1}`);
      edit(lines);
      return `${lines.join('\n')}\n`;
    };
    // 从后往前改，前面的行号不受增删影响
    const repo = initRepo(root);
    repo.write('long.txt', content(() => undefined));
    repo.commit('init');
    repo.git('checkout', '-b', 'feature/theirs');
    repo.write('long.txt', content(lines => {
      lines[109] = 'line 110 theirs';
      lines.splice(79, 5);
      lines[59] = 'line 60 theirs';
      lines[9] = 'line 10 theirs';
    }));
    repo.commit('theirs change');
    repo.git('checkout', 'main');
    repo.write('long.txt', content(lines => {
      lines[109] = 'line 110 ours';
      lines[59] = 'line 60 ours';
      lines.splice(29, 0, 'inserted 1', 'inserted 2', 'inserted 3', 'inserted 4', 'inserted 5');
      lines[9] = 'line 10 ours';
    }));
    repo.commit('ours change');
    repo.gitAllowFail('merge', 'feature/theirs');
    return repo;
  },

  /** 合并进行到一半：一个文件我方删了、对方改了；另一个文件我方改了、对方删了 */
  deleteConflict(root: string): FixtureRepo {
    const repo = initRepo(root);
    repo.write('deleted-by-us.txt', 'keep\n');
    repo.write('deleted-by-them.txt', 'keep\n');
    repo.commit('init');
    repo.git('checkout', '-b', 'feature/theirs');
    repo.write('deleted-by-us.txt', 'theirs change\n');
    repo.remove('deleted-by-them.txt');
    repo.commit('theirs change');
    repo.git('checkout', 'main');
    repo.remove('deleted-by-us.txt');
    repo.write('deleted-by-them.txt', 'ours change\n');
    repo.commit('ours change');
    repo.gitAllowFail('merge', 'feature/theirs');
    return repo;
  },

  /** 合并进行到一半：冲突的文件是 GBK 编码，不是 UTF-8 */
  encodingConflict(root: string): FixtureRepo {
    // “中文”两个字的 GBK 编码
    const chinese = [0xd6, 0xd0, 0xce, 0xc4];
    const line = (...extra: number[]) => Buffer.from([...chinese, ...extra, 0x0a]);
    const repo = initRepo(root);
    repo.write('gbk.txt', line());
    repo.commit('init');
    repo.git('checkout', '-b', 'feature/theirs');
    repo.write('gbk.txt', line(0x32));
    repo.commit('theirs change');
    repo.git('checkout', 'main');
    repo.write('gbk.txt', line(0x31));
    repo.commit('ours change');
    repo.gitAllowFail('merge', 'feature/theirs');
    return repo;
  },

  /** 有两条 stash 记录 */
  stash(root: string): FixtureRepo {
    const repo = scenarios.linear(root);
    repo.write('src/app.ts', 'export const version = 100;\n');
    repo.git('stash', 'push', '-m', 'first stash');
    repo.write('README.md', '# demo stashed\n');
    repo.git('stash', 'push', '-m', 'second stash');
    return repo;
  },

  /** HEAD 没有指向任何分支 */
  detached(root: string): FixtureRepo {
    const repo = scenarios.linear(root);
    repo.git('checkout', '--detach', 'HEAD~2');
    return repo;
  },

  /** rebase 进行到一半，停在冲突上 */
  rebaseInProgress(root: string): FixtureRepo {
    const repo = initRepo(root);
    repo.write('a.txt', 'base\n');
    repo.commit('init');
    repo.git('checkout', '-b', 'topic');
    repo.write('a.txt', 'topic\n');
    repo.commit('topic change');
    repo.git('checkout', 'main');
    repo.write('a.txt', 'main\n');
    repo.commit('main change');
    repo.git('checkout', 'topic');
    repo.gitAllowFail('rebase', 'main');
    return repo;
  },

  /** 主仓库里带一个子模块 libs/child */
  submodule(root: string): FixtureRepo {
    const childRoot = `${root}-child`;
    const child = initRepo(childRoot);
    child.write('child.txt', 'child\n');
    child.commit('child init');
    const repo = scenarios.linear(root);
    repo.git('-c', 'protocol.file.allow=always', 'submodule', 'add', childRoot, 'libs/child');
    repo.commit('add submodule');
    return repo;
  },

  /** 仓库里套着别的仓库：inner 在第一层，group/deep 在第二层；group 里还有一个没提交的普通文件 */
  nested(root: string): FixtureRepo {
    const repo = scenarios.linear(root);
    for (const folder of ['inner', 'group/deep']) {
      const child = initRepo(path.join(root, folder));
      child.write('file.txt', `${folder}\n`);
      child.commit(`${folder} init`);
    }
    repo.write('group/plain.txt', 'plain\n');
    return repo;
  },

  /** 截图用：书店项目，当前分支有几个没推送的提交，工作区里还有几处改动 */
  showcase(root: string): FixtureRepo {
    const { repo, commit } = showcaseHistory(root);
    repo.git('config', 'user.name', 'Ben Carter');
    repo.git('config', 'user.email', 'ben@example.com');
    repo.git('checkout', '-b', 'feature/checkout');
    repo.write('src/checkout/address.ts', 'export interface Address {\n  name: string;\n  street: string;\n  city: string;\n}\n');
    commit('ben', 'Add delivery address');
    repo.write('src/checkout/validate.ts', "import { Address } from './address';\n\nexport function isComplete(address: Address): boolean {\n  return Boolean(address.name && address.street && address.city);\n}\n");
    commit('ben', 'Check that the address is complete');
    repo.write('src/checkout/order.ts', "import { Address } from './address';\n\nexport interface Order {\n  address: Address;\n  total: number;\n}\n");
    commit('ben', 'Create the order');
    repo.write('src/checkout/address.ts', 'export interface Address {\n  name: string;\n  street: string;\n  city: string;\n  postcode: string;\n}\n');
    commit('ben', 'fixup! Add delivery address');
    repo.git('checkout', '-b', 'feature/reviews', 'main');
    repo.write('src/reviews/review.ts', 'export interface Review {\n  bookId: string;\n  stars: number;\n  text: string;\n}\n');
    commit('maya', 'Let readers write reviews');
    repo.git('checkout', 'feature/checkout');

    repo.write('src/cart/total.ts', cartSource({
      emptyCheck: true,
      shipping: '  return amount >= 35 ? 0 : 4.9;',
      discount: '  const discount = amount >= 100 ? amount * 0.1 : 0;\n  return roundPrice(amount - discount + shipping(amount));',
    }));
    repo.write('src/catalog/book.ts', 'export interface Book {\n  id: string;\n  title: string;\n  author: string;\n  price: number;\n}\n');
    repo.write('src/checkout/payment.ts', "export type PaymentMethod = 'card' | 'invoice';\n");
    repo.write('README.md', '# Bookshop\n\nA small online bookshop.\n\nRun `npm start` to try it.\n');
    return repo;
  },

  /** 截图用：书店项目合并到一半，购物车文件里有冲突，也有能自动合并的改动 */
  showcaseMerge(root: string): FixtureRepo {
    const { repo, commit } = showcaseHistory(root);
    repo.git('checkout', '-b', 'feature/discount');
    repo.write('src/cart/total.ts', cartSource({
      emptyCheck: true,
      shipping: '  return amount >= 35 ? 0 : 4.9;',
      discount: '  const discount = amount >= 100 ? amount * 0.1 : 0;\n  return roundPrice(amount - discount + shipping(amount));',
    }));
    commit('ben', 'Give a discount on large orders');
    repo.git('checkout', 'main');
    repo.write('src/cart/total.ts', cartSource({
      rounding: '  return Number(value.toFixed(2));',
      shipping: '  return amount >= 40 ? 0 : 3.9;',
    }));
    commit('alice', 'Lower the shipping price');
    repo.gitAllowFail('merge', 'feature/discount');
    return repo;
  },
};

export type ScenarioName = keyof typeof scenarios;
