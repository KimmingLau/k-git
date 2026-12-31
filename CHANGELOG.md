# Changelog

**English** | [简体中文](#更新日志)

## 0.2.6 (2026-12-31)

**Changed**

- Command IDs now start with `k-git.` instead of `git-plus.`. If you changed any K-Git keyboard shortcuts, please set them again. The default shortcuts still work.
- The K-Git icon and panels return to their default places. In Cursor, right-click the icon and choose "Keep 'K-Git'" again.
- If you moved the built-in Source Control to the bottom panel, it returns to the side bar. K-Git asks once more whether to move it.
- Git Log: checking out a branch from the right-click menu now offers to keep or discard local changes that would be overwritten, like the branch list does.

**Added**

- Branch list: branches in use by another worktree are marked. When you check out such a branch, K-Git shows the worktree's folder and offers to open it in a new window.

**Fixed**

- Repositories more than one folder below the workspace folder are now found. K-Git searches 3 folder levels deep; change this with the new `K-Git.repositoryScanDepth` setting.
- A repository inside another repository is no longer listed as an unversioned file of the outer repository, where committing it by mistake was easy.

## 0.2.5 (2026-12-29)

**Changed**

- Branch list: double-click a branch or tag to show its history. A single click no longer does this, and double-clicking no longer checks out the branch. Use Checkout in the right-click menu instead.
- Branch list: the branch or tag shown in Git Log stays highlighted.
- Diff: added and deleted files are shown in a single pane.

**Added**

- Git Log can be opened in its own window, for example on a second screen. Click the window button in the Git Log title bar. The branch list moves with it, and files you click open in the main window.
- Diff: drag the divider in the side-by-side view to change the width of the two sides. Double-click it to make them equal again.
- Diff: horizontal scrollbars at the bottom of the side-by-side view.
- License texts of the third-party software included in the extension.

**Fixed**

- Right-click menus no longer run past the edge of a narrow side bar.
- Diff: in the unified view, the revert button stays visible when lines are long.

## 0.2.4 (2026-12-28)

**Changed**

- Git Log: each commit shows only its most important branch or tag, plus the number of others. The details panel lists all of them.
- Git Log: the details panel opens when you click a commit and can be closed.

**Fixed**

- Diff: only the lines that really changed are marked. In large files, everything between two distant changes used to be marked as changed.
- Diff: line numbers and checkboxes line up with the code when unchanged lines are folded.
- Diff: in the unified view, each revert button sits next to its own change.
- Git Log: long branch and tag names no longer overflow.
- Git Log: details no longer keep loading after you reduce a multiple selection to one commit.

## 0.2.3 (2026-12-28)

**Changed**

- Setting names now start with `K-Git.` instead of `git-plus.`. Values saved under the old names are not carried over, so please set them again.

## 0.2.2 (2026-12-27)

**Changed**

- On first launch, K-Git asks before moving the built-in Source Control view to the bottom panel. It asks only once.

## 0.2.1 (2026-12-27)

- Commit panel, diff viewer, Git Log, branches, tags and stashes, merge editor, interactive rebase, and file history.
- English and Simplified Chinese interface.

---

# 更新日志

[English](#changelog) | **简体中文**

## 0.2.6（2026-12-31）

**变更**

- 命令 ID 改为以 `k-git.` 开头，以前是 `git-plus.`。如果改过 K-Git 的快捷键，需要重新设置。默认快捷键不受影响。
- K-Git 的图标和面板会回到默认位置。在 Cursor 里需要重新右键图标，选择“Keep 'K-Git'”。
- 之前移到底部面板的源代码管理会回到侧边栏，K-Git 会再问一次要不要移动。
- Git Log：用右键菜单切换分支时，如果本地改动会被覆盖，现在也可以选择带着改动切换或丢弃改动，和分支区一致。

**新增**

- 分支区：被其他 worktree 占用的分支会带标记。切换到这种分支时，会显示那个 worktree 的目录，并可以在新窗口打开它。

**修复**

- 离工作区文件夹不止一层的仓库现在也能找到。默认往下找 3 层目录，可以用新增的设置 `K-Git.repositoryScanDepth` 调整。
- 套在另一个仓库里的仓库，不再作为未跟踪文件出现在外层仓库的改动列表里；以前很容易把它误提交进去。

## 0.2.5（2026-12-29）

**变更**

- 分支区：双击分支或 Tag 才显示它的历史，单击不再显示。双击也不再切换分支，请改用右键菜单里的“切换到此分支”。
- 分支区：Git Log 正在显示的分支或 Tag 会保持选中。
- Diff：新增和删除的文件只显示一栏。

**新增**

- Git Log 可以在独立窗口中打开，例如放到第二个屏幕上。点 Git Log 标题栏里的窗口按钮即可。分支区会跟着过去，点文件时在主窗口显示。
- Diff：并排显示时可以拖动中间的分割线调整左右宽度，双击分割线恢复对半。
- Diff：并排显示时底部有横向滚动条。
- 附上插件所含第三方开源软件的许可证全文。

**修复**

- 侧边栏较窄时，右键菜单不再超出边界。
- Diff：单栏显示时，代码行较长也能看到撤销按钮。

## 0.2.4（2026-12-28）

**变更**

- Git Log：每个提交只显示一个最重要的分支或 Tag，其余的显示为数量，完整列表在详情面板里。
- Git Log：点击提交才打开详情面板，并且可以关闭。

**修复**

- Diff：只标出真正改动的行。以前在大文件里，相隔较远的两处改动之间的内容会全部标成已修改。
- Diff：折叠没有改动的代码后，行号和勾选框仍与代码对齐。
- Diff：单栏显示时，每个撤销按钮都在对应的改动旁边。
- Git Log：较长的分支名和 Tag 名不再溢出。
- Git Log：多选减到只剩一个提交时，详情不再一直加载。

## 0.2.3（2026-12-28）

**变更**

- 设置项的名称改为以 `K-Git.` 开头，以前是 `git-plus.`。旧名称下保存的值不会自动搬过来，需要重新设置。

## 0.2.2（2026-12-27）

**变更**

- 首次启动时，先询问要不要把自带的源代码管理移到底部面板，同意后才移动。只问一次。

## 0.2.1（2026-12-27）

- 提交面板、Diff、Git Log、分支、Tag 和 Stash、合并编辑器、交互式 Rebase 和文件历史。
- 支持英文和简体中文界面。
