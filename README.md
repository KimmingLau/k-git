# K-Git

VS Code / Cursor 扩展：把 IntelliJ IDEA 的 Git 使用体验带到编辑器里。界面跟随编辑器的语言（中文、英文）和主题。

## 功能

| 功能 | 说明 |
|---|---|
| 提交面板 | 改动按目录树或列表显示；勾选只是标记，提交时只提交勾选的文件；可以只提交文件里的某几块改动；Amend、Sign-off、历史提交说明；回滚、加入 .gitignore |
| Diff | 并排或单栏，语法高亮，字符级差异；本地改动可以直接编辑；每块改动可以单独勾选或撤销 |
| Git Log | 提交图，按分支、作者、日期、文字或提交号过滤；看提交详情和改动；Cherry-Pick、Revert、Reset、新建分支和 Tag |
| 改写历史 | 撤销提交、修改提交说明、Fixup、Squash、删除提交、交互式 Rebase（调整顺序、压缩、改说明） |
| 分支 | 分支树（搜索、收藏），切换、新建、改名、删除、合并、Rebase、比较；状态栏可以切换分支 |
| 远程 | 推送（先确认推什么，强制推送用 `--force-with-lease`）、拉取、更新项目、Fetch |
| Stash 和 Tag | 存入、应用、删除、从 Stash 建分支；Tag 的创建、删除、推送 |
| 合并冲突 | 三栏合并编辑器（我的、结果、对方），没有冲突的改动自动合并；也可以整个文件接受某一边 |
| 标注和历史 | Annotate（Git Blame）、文件历史、选中部分的历史、与分支或 Tag 比较 |
| 多仓库 | 工作区里有多个仓库或子模块时，可以在提交面板和 Git Log 里切换当前仓库 |

入口：活动栏的 K-Git 图标（提交面板和分支）、底部面板的 Git Log、编辑器和资源管理器右键菜单里的 K-Git 子菜单。

安装后第一次打开 Git 项目时，K-Git 会把编辑器自带的“源代码管理”（包括 GitLens 等扩展放在里面的视图）移到底部面板，左侧只留 K-Git 一个 Git 入口。只做一次。

- Cursor 默认不固定扩展的图标：右键 K-Git 图标，选择“Keep 'K-Git'”。
- 想恢复原样：在命令面板运行 `View: Reset View Locations`（重置视图位置）。所有手动移动过的视图都会一起还原。

## 设置项

| 设置 | 默认值 | 说明 |
|---|---|---|
| `git-plus.uiStyle` | rounded | 界面风格：rounded 圆润（小圆角、圆角方形按钮、行距紧凑），capsule 胶囊（大圆角、胶囊形按钮、行距宽松）。改了立即生效 |
| `git-plus.maxLogEntries` | 1000 | Git Log 每次加载多少个提交 |
| `git-plus.showAllBranches` | true | Git Log 是否显示所有分支 |
| `git-plus.dateFormat` | absolute | Git Log 的时间显示成具体日期，还是"3 天前"这种（relative） |
| `git-plus.updateMethod` | merge | 更新项目和更新分支时用 merge 还是 rebase |
| `git-plus.protectedBranches` | main、master | 这些分支不提供强制推送 |
| `git-plus.autoFetchInterval` | 0 | 每隔多少分钟在后台 Fetch 一次，0 表示关闭 |
| `git-plus.commitMessage.subjectLimit` | 72 | 提交说明第一行超过这个长度时提醒，0 表示不检查 |
| `git-plus.commitMessage.blankLineAfterSubject` | true | 第一行后面没有空行时提醒 |

## 前置要求

- [Node.js](https://nodejs.org/)（建议当前 LTS）
- npm（随 Node 安装）
- [Visual Studio Code](https://code.visualstudio.com/)（开发与本机调试时使用）

## 本地安装依赖

在项目根目录执行：

```bash
npm install
```

Webview 前端在 `webview-ui/` 下为独立包，首次构建或克隆仓库后需要再安装一次：

```bash
cd webview-ui && npm install && cd ..
```

（根目录的 `npm run build` 会进入 `webview-ui` 执行构建，若未执行上述步骤，会因缺少依赖而失败。）

## 构建

根目录一键构建扩展主进程与 Webview：

```bash
npm run build
```

开发时可使用监听模式（扩展与 Webview 同时 watch）：

```bash
npm run watch
```

## 测试与验证

### 自动化测试

```bash
npm test
```

用 vitest 对着临时生成的测试仓库真实执行 git 命令（Windows 上约需 3 分钟）。

### 浏览器测试台

```bash
npm run harness
```

不启动 VS Code，直接在浏览器 `http://localhost:5199/` 里运行各个界面，背后是真实的控制器和 `.fixtures/` 下的测试仓库。可在页面顶部切换场景和深浅色。

### 静态检查

```bash
npm run lint
```

使用 ESLint 检查 `src/` 下的 TypeScript 代码。

### 在 VS Code 中调试扩展

1. 执行 `npm run build`（或 `npm run watch` 保持产物更新）。
2. 用 VS Code 打开本仓库根目录。
3. 在「运行与调试」中新建或选用 **Launch Extension** 类配置（类型为 **Extension**），启动调试（通常为 F5）。会打开 **Extension Development Host** 新窗口，在该窗口中打开含 `.git` 的工作区即可验证扩展行为。

若本地尚无 `launch.json`，可在调试面板选择「创建 launch.json」并选用 **VS Code Extension Development** 模板。

## 打包

生成可分发的 `.vsix` 安装包：

```bash
npm run package
```

该命令会调用 `@vscode/vsce` 的 `vsce package`。发布前会通过 `vscode:prepublish` 自动执行 `npm run build`，因此一般无需先手动 `build`。

产物为当前目录下的 `vscode-k-git-0.x.x.vsix`（版本号与 `package.json` 中 `version` 一致）。

在 VS Code 中安装本地包：**Extensions** → 右上角 `…` → **Install from VSIX…**，选择上述文件。

## 脚本一览

| 命令 | 说明 |
|------|------|
| `npm run build` | 构建扩展 + Webview |
| `npm run watch` | 开发监听 |
| `npm run lint` | ESLint 检查 |
| `npm test` | 自动化测试 |
| `npm run harness` | 浏览器测试台 |
| `npm run package` | 打 `.vsix` 包 |
