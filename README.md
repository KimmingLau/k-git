# K-Git

**English** | [简体中文](#简体中文)

K-Git is a small Git extension for VS Code and Cursor. It puts everyday Git work (committing, browsing history, managing branches, resolving conflicts) into a few simple panels.

It is a personal project and still has rough edges. If something does not work well for you, please [open an issue](https://github.com/KimmingLau/k-git/issues). Suggestions are very welcome.

![K-Git with the commit panel, a side-by-side diff and Git Log](docs/images/overview-en.png)

## Features

- **Commit panel**: check the files you want to commit, or only some of the changes inside a file. Supports amend, sign-off and previous commit messages.
- **Diff viewer**: side-by-side or unified view with syntax highlighting. Local changes can be edited or reverted in place.
- **Git Log**: a commit graph you can filter by branch, author, date, text or hash, with cherry-pick, revert and reset. It can also be opened in its own window for a second screen.
- **Branches, tags and stashes**: search, favorite, create, switch, merge, rebase and compare branches; manage tags and stashes.
- **Remotes**: fetch, pull, update and push. You see what will be pushed before it happens.
- **Merge editor**: three panes for resolving conflicts. Changes that do not conflict are merged for you.
- **Commit history editing**: undo, reword, fixup, squash, drop, and interactive rebase.
- **File history**: Git Blame annotations, history of a file or a selection, and comparison with a branch or tag.

The interface follows your editor's theme and is available in English and Simplified Chinese.

### Commit only part of a file

Check the changes you want, write a message, and commit. The rest stays in your working tree.

![Checking one change in a file and committing it](docs/images/partial-commit-en.gif)

### Git Log

![Commit graph with branches, tags and commit details](docs/images/git-log-en.png)

### Merge editor

![Three panes showing your version, the result and their version](docs/images/merge-editor-en.png)

## Getting started

You need [Git](https://git-scm.com/) installed. Open a folder that contains a Git repository, then:

| Where | What |
|---|---|
| K-Git icon in the activity bar | Commit panel and branches (`Ctrl+Alt+K`, macOS `Cmd+Alt+K`) |
| Git Log in the bottom panel | Commit graph and history (`Ctrl+Alt+L`, macOS `Cmd+Alt+L`) |
| K-Git submenu when you right-click a file | Annotate, history, compare, roll back |

**About the first launch:** the first time you open a Git project, K-Git asks whether to move the built-in Source Control view, including views other extensions put there, to the bottom panel. Nothing moves unless you agree, and it asks only once. To undo the move, run `View: Reset View Locations` from the Command Palette. This also resets any other views you have moved.

In Cursor, the K-Git icon may not be pinned by default. Right-click it and choose "Keep 'K-Git'".

## Settings

| Setting | Default | Description |
|---|---|---|
| `K-Git.uiStyle` | `rounded` | Look of the panels: `rounded` (compact) or `capsule` (larger radii, roomier) |
| `K-Git.maxLogEntries` | `1000` | Number of commits Git Log loads at a time |
| `K-Git.showAllBranches` | `true` | Show all branches in Git Log |
| `K-Git.dateFormat` | `absolute` | Show commit times as dates (`absolute`) or as "3 d ago" (`relative`) |
| `K-Git.updateMethod` | `merge` | Bring in remote commits with `merge` or `rebase` |
| `K-Git.protectedBranches` | `main`, `master` | Branches that are never offered a force push |
| `K-Git.autoFetchInterval` | `0` | Fetch in the background every this many minutes; `0` turns it off. Reload the window to apply |
| `K-Git.commitMessage.subjectLimit` | `72` | Warn when the first line of a commit message is longer than this; `0` turns it off |
| `K-Git.commitMessage.blankLineAfterSubject` | `true` | Warn when the first line is not followed by a blank line |

## Known limitations

- With several repositories in a workspace, K-Git shows one at a time. You can switch between them in the panels.
- History that contains merge commits cannot be edited with interactive rebase.

## Contributing

Issues and pull requests are appreciated. See the [development notes](docs/development.md) (in Chinese) for how to build and test.

## Acknowledgements

K-Git is built on the work of these open-source projects, with thanks to their authors: [CodeMirror](https://codemirror.net/), [React](https://react.dev/), [Zustand](https://github.com/pmndrs/zustand) and [TanStack Virtual](https://tanstack.com/virtual) (MIT), [Codicons](https://github.com/microsoft/vscode-codicons) by Microsoft ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), and an icon from [Feather](https://github.com/feathericons/feather) (MIT).

## License

[MIT](LICENSE)

---

# 简体中文

[English](#k-git) | **简体中文**

K-Git 是一个用于 VS Code 和 Cursor 的 Git 小扩展，把提交、看历史、管理分支、解决冲突这些日常操作放进几个简单的面板里。

这是一个个人项目，还有不少不完善的地方。如果用着不顺手，欢迎[提 issue](https://github.com/KimmingLau/k-git/issues) 告诉我，也非常欢迎各种建议。

![K-Git 的提交面板、并排 Diff 和 Git Log](docs/images/overview-zh-cn.png)

## 功能

- **提交面板**：勾选要提交的文件，也可以只提交文件里的某几处改动。支持 Amend、Sign-off 和历史提交说明。
- **Diff**：并排或单栏显示，带语法高亮。本地改动可以直接编辑或撤销。
- **Git Log**：提交图，可以按分支、作者、日期、文字或提交号过滤，支持 Cherry-Pick、Revert 和 Reset。也可以在独立窗口中打开，放到第二个屏幕上。
- **分支、Tag 和 Stash**：搜索、收藏、新建、切换、合并、Rebase 和比较分支，管理 Tag 和 Stash。
- **远程**：Fetch、拉取、更新和推送，推送前会先列出要推送的内容。
- **合并编辑器**：用三栏界面解决冲突，没有冲突的改动会自动合并。
- **整理提交历史**：撤销提交、修改提交说明、Fixup、Squash、删除提交和交互式 Rebase。
- **文件历史**：Git Blame 标注、文件或选中部分的历史、与分支或 Tag 比较。

界面跟随编辑器的主题，支持英文和简体中文。

### 只提交文件里的一部分改动

勾选想提交的改动，写好说明再提交，其余改动会留在工作区。

![勾选文件里的一处改动并提交](docs/images/partial-commit-zh-cn.gif)

### Git Log

![提交图、分支、Tag 和提交详情](docs/images/git-log-zh-cn.png)

### 合并编辑器

![三栏分别是我的版本、合并结果和对方的版本](docs/images/merge-editor-zh-cn.png)

## 开始使用

需要先安装 [Git](https://git-scm.com/)。打开一个包含 Git 仓库的文件夹，然后：

| 位置 | 内容 |
|---|---|
| 活动栏的 K-Git 图标 | 提交面板和分支（`Ctrl+Alt+K`，macOS 为 `Cmd+Alt+K`） |
| 底部面板的 Git Log | 提交图和历史（`Ctrl+Alt+L`，macOS 为 `Cmd+Alt+L`） |
| 右键点击文件，K-Git 子菜单 | 标注、历史、比较、回滚 |

**关于首次启动：** 第一次打开 Git 项目时，K-Git 会问你要不要把编辑器自带的“源代码管理”视图（包括其他扩展放在里面的视图）移到底部面板。你同意才会移动，而且只问一次。移动后想恢复原样，可以在命令面板运行 `View: Reset View Locations`（重置视图位置），其他手动移动过的视图也会一起还原。

在 Cursor 里，K-Git 图标默认可能没有固定。右键点击图标，选择“Keep 'K-Git'”即可。

## 设置项

| 设置 | 默认值 | 说明 |
|---|---|---|
| `K-Git.uiStyle` | `rounded` | 界面风格：`rounded`（圆润、紧凑）或 `capsule`（大圆角、宽松） |
| `K-Git.maxLogEntries` | `1000` | Git Log 每次加载多少个提交 |
| `K-Git.showAllBranches` | `true` | Git Log 是否显示所有分支 |
| `K-Git.dateFormat` | `absolute` | 提交时间显示为具体日期（`absolute`）或“3 天前”（`relative`） |
| `K-Git.updateMethod` | `merge` | 用 `merge` 还是 `rebase` 并入远程提交 |
| `K-Git.protectedBranches` | `main`、`master` | 不提供强制推送的分支 |
| `K-Git.autoFetchInterval` | `0` | 每隔多少分钟在后台 Fetch 一次，`0` 表示关闭。重新加载窗口后生效 |
| `K-Git.commitMessage.subjectLimit` | `72` | 提交说明第一行超过这个长度时提醒，`0` 表示不检查 |
| `K-Git.commitMessage.blankLineAfterSubject` | `true` | 提交说明第一行后面没有空行时提醒 |

## 已知限制

- 工作区里有多个仓库时，一次只显示其中一个，可以在面板里切换。
- 包含合并提交的历史，不能用交互式 Rebase 整理。

## 参与贡献

欢迎提 issue 和 Pull Request。构建和测试方法见[开发说明](docs/development.md)。

## 致谢

K-Git 的实现离不开这些开源项目，感谢它们的作者：[CodeMirror](https://codemirror.net/)、[React](https://react.dev/)、[Zustand](https://github.com/pmndrs/zustand)、[TanStack Virtual](https://tanstack.com/virtual)（MIT），Microsoft 的 [Codicons](https://github.com/microsoft/vscode-codicons)（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)），以及 [Feather](https://github.com/feathericons/feather) 的一个图标（MIT）。

## 许可证

[MIT](LICENSE)
