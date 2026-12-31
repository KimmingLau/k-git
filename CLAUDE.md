# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

### Install dependencies
```bash
npm install
cd webview-ui && npm install
```

### Build
```bash
npm run build              # Build both extension and webview
npm run build:extension    # Extension only (esbuild)
npm run build:webview      # Webview only (Vite)
npm run watch              # Watch both concurrently
```

### Lint, type check, test
```bash
npm run lint               # ESLint on src/
npx tsc --noEmit -p .      # Type check extension (esbuild does not type check)
cd webview-ui && npx tsc --noEmit   # Type check webview
npm test                   # vitest: runs real git against temporary fixture repos (slow on Windows, ~3 min)
```

### Browser harness (run the webviews without VSCode)
```bash
npm run harness            # builds webview + harness, serves http://localhost:5199/
npm run harness -- conflict 5199   # pick a fixture scenario (see scripts/fixtures/build.ts)
```
The harness lays out the four webviews like VSCode (sidebar, editor tabs, bottom log panel), wires them to the real controllers and a real fixture repo under `.fixtures/`, and renders host dialogs/toasts as HTML. Use it for interactive verification (right-click, typing) and check results with `git` in `.fixtures/<scenario>`.

### Package
```bash
npm run package            # Generate .vsix with vsce
```

`CHANGELOG.md` is shown on the extension's page. When a change is noticeable to users, add a line under "Unreleased" in both the English and the Chinese half; on release, replace that heading with the version and date.

### Debug in a real editor
`cursor --extensionDevelopmentPath=<repo> <folder>` (or F5 in VSCode). Note: if Cursor is not already running this also restores the previous session's windows as Extension Development Hosts; add `--user-data-dir <dir>` to run an isolated instance.

## Architecture

Three layers. Only the outermost one imports `vscode`.

### Git layer — `src/git/` (no vscode dependency)
- **`GitRunner.ts`** — spawns `git` in a repo directory. `run`/`runBuffer`/`tryRun`; `write()` queues mutating commands so they never run concurrently.
- **`RepositoryManager.ts`** — discovers repositories (workspace folders, folders with a `.git` up to `repositoryScanDepth` levels below them, submodules) and tracks the active one. A repository nested in another one is a repository of its own; the outer one's change list leaves its folder out (`changes.toChanges`). A `Repository` is `{ id, root, gitDir, name, git }`.
- **Domain modules** — plain functions taking a `GitRunner`: `status.ts`, `changes.ts` (local changes vs HEAD, rollback, ignore), `commit.ts`, `operation.ts` (merge/rebase/cherry-pick/revert in progress), `log.ts`, `branches.ts` (branches and tags), `remote.ts`, `stash.ts`, `diffContent.ts`, `merge.ts`.
- **Commit model** — checkboxes only mark files; the index is ignored. `commit.commitChanges` builds a temporary index (`GIT_INDEX_FILE`) from HEAD plus the checked files, commits with it (hooks run), then syncs the real index for the committed paths. While a merge is in progress `commitAll` is used instead. Parsers use NUL/control-character separated output (`-z`), never line-based porcelain.
- **`GraphLayout.ts`** — lane assignment for the commit graph.
- **`types.ts`** — the single source of types and IPC messages. `webview-ui/src/shared/types.ts` only re-exports it.

### Controllers — `src/controllers/` (no vscode dependency)
- **`host.ts`** — the `Host` interface: everything a controller needs from the environment (info/error, confirm, input, pick, progress, open file, settings, reveal/close view).
- **`Controller.ts`** — base class. `connect(sink)` / `receive(message)` / `refresh()`. Errors are reported through `Host.error` and an `operationResult`; messages carrying `requestId` get a `requestDone` reply.
- **`SidebarController`**, **`LogController`**, **`DiffController`**, **`MergeController`** — one per webview. **`App.ts`** wires them together.
- **`RefActions.ts`** — branch / tag / stash / remote operations (`app.refs`): asks the user through `Host`, runs git, reports the result. Used by the sidebar's `branchAction` / `tagAction` / `stashAction` / `repoAction` messages, the status-bar branch switcher and "Commit and Push". A branch in use by another worktree (`BranchInfo.worktreePath`) cannot be checked out here: `blockedByWorktree` says so and offers to open that folder (`host.openFolder`). Push always goes through `remote.planPush` so the user sees target and commit count first; force push uses `--force-with-lease` and is never offered for `protectedBranches`.
- Confirmation and input dialogs are always shown by the host (`host.confirm` / `host.input`). Never use `confirm()` / `prompt()` in a webview: VSCode blocks them.

### VSCode glue — `src/extension.ts`, `src/vscode/`
- **`VscodeHost.ts`** — implements `Host` with VSCode dialogs and manages the diff/merge `WebviewPanel`s.
- **`webviews.ts`** — `connectWebview` and `ControllerViewProvider` (the sidebar view).
- **`LogViews.ts`** — where Git Log lives: the bottom panel or its own window. VSCode can only move editor tabs to a new window, not panel views, so the window is a second webview (an editor tab moved with `workbench.action.moveEditorToNewWindow`, restored after a restart by a `WebviewPanelSerializer`). Only one of the two is connected to `LogController`; the other shows a notice. The page learns its place from `<html data-log-place>` (`LogPlace`). While the window is open (`LogController.inWindow`) the branch list (`shared/BranchSection.tsx`) is shown there instead of in the sidebar, diffs keep the focus in the log window, and editors open in `ViewColumn.One`, which is always in the main window. The harness shows the window as an editor tab.
- **`extension.ts`** — activation, commands, file watchers (`.git` state files → refresh everything; worktree files → refresh status).
- **`replaceSourceControl.ts`** — on first activation, asks whether to move the built-in Source Control away; if the user agrees, moves every view of the built-in Source Control container (plus views other extensions put there, and Cursor's Agent Review) to the `k-git-scm` panel container with `vscode.moveViews`; an empty container loses its side bar icon. Asks once (`globalState`); a declined or dismissed question is not repeated. Cursor does not pin extension icons and has no command for it, so the user is told how to pin K-Git.
- **`src/utils/webviewHelper.ts`** — loads built HTML, rewrites asset paths, injects CSP and nonces.

### Webview (React + Vite) — `webview-ui/src/`
Five React apps, each with its own `index.html`, built into `dist/webview/src/<name>/`.

| App dir | Purpose |
|---|---|
| `sidebar/` | Commit panel, branch list |
| `log/` | Commit graph and history (bottom panel, or its own window together with the branch list) |
| `diff/` | Diff viewer with hunk-level actions |
| `merge/` | 3-pane merge editor (yours, result, theirs) |
| `rebase/` | Interactive rebase editor |
| `shared/` | `types.ts` re-export, VSCode API bridge (`vscodeApi.ts`: `postMessage`, `request`, `onMessage`, `getState`/`setState`), `i18n.ts`, and the design system in `ui/` |

State is managed with **Zustand**. Large commit lists use **@tanstack/react-virtual**.

### Design system — `webview-ui/src/shared/ui/`
- `tokens.css` — design variables (`--kg-*`), all colors derived from `--vscode-*` theme variables. Two shape styles, chosen by the `uiStyle` setting: `rounded` (default, in `:root`: small radii, tighter rows) and `capsule` (`[data-style='capsule']`: large radii, pill buttons, round checkboxes). `webviewHelper` writes the style to `<html data-style>`; when the setting changes, `App.applyUiStyle` sends `setUiStyle` to every open webview. Never hard-code radii or row heights: use the variables, and `useRowVirtualizer` (`ui/uiStyle.ts`) for long lists.
- `components.css` + `index.tsx` — `Icon` (codicons), `Button`, `IconButton`, `Checkbox` (tri-state), `Chip`, `useContextMenu`, `useDragResize`. New UI must use these and the `kg-*` classes; do not hand-roll menus, buttons or hard-coded colors.
- All four apps are on the design system.

### Git Log — `webview-ui/src/log/`
- `getLog` returns `{ commits, hasMore }` with structured refs (`RefLabel`) and Unix timestamps; filters are `LogFilters` (branch, author, search text or hash, since, path).
- `GraphLayout.assignLanes` assigns a column and a color *index* per branch line (a line keeps its color from tip to end). The webview maps indexes to `--kg-lane-N`; ref chips take the color of their commit's line.
- The sidebar's branch list opens a branch's or tag's history on double click (a single click does nothing; checkout is only in the context menu). The highlighted row is the log's branch filter, not a click state: `LogController.refresh` and the sidebar's own refresh send it as `setLogBranch`, so it also follows changes made in the log toolbar.
- Paging: the webview posts `loadMoreCommits` near the bottom; the controller raises its limit and re-sends the whole list (layout needs all rows).
- A row shows only its most important ref (`refs.ts`: HEAD's branch, local, remote, tag) plus `+N`; the details panel lists all of them.
- The details panel is hidden until a commit is clicked (`detailsOpen` in the store) and has its own close button. Arrow keys and right-clicks only move the selection; they do not open it. `Details` itself requests `getCommitDetail` whenever `missingDetailHash` returns a hash; code that changes the selection only calls `select`.
- Details panel shows the changed-file tree (`src/git/fileTree.ts`, shared with the controllers so that previous / next file follows the displayed order) plus commit info, or a "compared with working tree" file list (`COMPARE:<hash>` diff source).

### Diff viewer — `webview-ui/src/diff/` (CodeMirror 6)
- The controller sends both file contents (`loadDiff.content`), not a patch. `src/git/diffContent.ts` reads the two sides and classifies text / image / binary / too large.
- `editor.ts` wraps `@codemirror/merge` (split `MergeView` or `unifiedMergeView`), adds the per-chunk checkbox gutter and revert buttons. `languages.ts` lazy-loads syntax highlighting by file extension.
- `lineFirstDiff.ts` compares by line first, then by character inside the changed lines. Always pass its `diffConfig` to `Chunk.build` and to the merge views: the merge views' own default gives up on large files and marks everything between the first and the last change.
- `splitPanes.ts` adds the draggable divider (the revert column when editable, a narrow bar when read-only) and the bottom scrollbars of the split view. Both editors are as tall as the whole file, so their own horizontal scrollbars sit at the end of the file and are hidden; the ones at the bottom are synced copies.
- Files that exist on one side only (`DiffContent.onlySide`: added or deleted) are shown in a single pane: the unified view of that side against an empty original, whatever layout the user chose.
- Previous / next change moves on to the adjacent file at either end (`openAdjacentFileDiff` with `landing`, answered by `loadDiff.landing`).
- Checking a file or chunk must not run git: the controller re-sends the cached `loadChanges` and a `loadChunkSelection`.
- Local changes are editable; edits are debounced and written back with `writeFile` (line endings of the file on disk are kept).
- Per-chunk commit: `chunks.ts` gives each chunk a content-based key and computes the "only checked chunks applied" file content. The webview sends it with `setChunkSelection`; `SidebarController` stores it and `commitChanges` stages that content via `hash-object` + `update-index --cacheinfo`. If the file changed on disk after the selection was made, the commit is refused with an explanation.

### Merge editor — `webview-ui/src/merge/` (CodeMirror 6)
- The controller sends the three versions from the index stages (`MergeConflict`: base / ours / theirs, LF-normalized, plus the two side labels). `src/git/merge.ts` reads them; `saveMergeResult` writes the result back keeping CRLF if "ours" used it.
- `merge3.ts` (pure, tested in `merge3.test.ts`) does the three-way comparison in the webview: lines keep their own line break, each side is diffed against base, and overlapping or touching changes become one region of kind `ours` / `theirs` / `both` / `conflict`. `initialResult` is base plus every non-conflicting change; conflicts start as the base text.
- `editor.ts` builds three editors. The middle one is editable and tracks every region's character range and per-side state (`pending` / `applied` / `ignored`) in a `StateField`; undo restores both text and state (`invertedEffects`). Side panes show accept / ignore buttons for conflicts. Accepting the second side appends it after the first. A conflict counts as resolved once one side is applied or both are ignored. Scrolling is synchronized by mapping lines through the regions.
- Files that cannot be merged line by line (one side deleted the file, binary, not UTF-8) never open the editor: `MergeController` asks which version to keep (`host.pick`) and calls `merge.acceptSide`. The same function backs "Accept Yours / Accept Theirs" in the commit panel's conflict menu (`resolveConflicts` message).
- After the last conflict is resolved: during a merge the user is told to commit (the commit box is prefilled with git's merge message); during rebase / cherry-pick / revert they are asked whether to continue.

### Rewriting history — `src/git/rebase.ts`, `RebaseController`, `webview-ui/src/rebase/`
- Everything goes through `rebase.interactiveRebase(git, base, steps)`: steps are `RebaseStep[]` oldest first (`pick` / `reword` / `squash` / `fixup` / `drop`) and must cover exactly `base..HEAD`. It writes its own todo list and runs `git rebase -i --autostash` with `GIT_SEQUENCE_EDITOR` set to "this process as node, copy the prepared todo" (`process.execPath` + `ELECTRON_RUN_AS_NODE`). No message editor is used: squash and fixup both become `fixup`, and a group's final message is set with an `exec git commit --amend -F <file>` line guarded by the author time, so a commit that became empty and was dropped never gives its message to the previous commit. Temp files live in `.git/kgit-rebase` because a rebase paused on a conflict still needs them.
- Dropping every commit in the range becomes `git reset --keep <base>`. Ranges containing merge commits are refused.
- `rebasePlan.ts` holds the pure planning functions (`planSquash`, `planAutosquash`, `findPlanProblem`); the webview imports it too.
- `RebaseController.run` backs the log menu (`historyAction`: undo commit, edit message, fixup / squash into, drop, squash commits, interactive rebase). Fixup / Squash Into only prefill the commit box with `fixup! …`; the interactive rebase editor then arranges such commits automatically. Commits that are already on a remote branch need a confirmation first. A conflict is not an error: the rebase stays in progress and the commit panel's banner takes over.

### Annotate and file history
- `src/git/blame.ts` parses `git blame --porcelain` into one `BlameLine` per line. The current file is blamed with `--contents -` (the editor's text on stdin) so unsaved edits line up; uncommitted lines have no hash.
- `src/controllers/annotations.ts` (pure) turns blame lines into equal-width "date author" labels and an age level per line (ranked within the file, CJK counted as two columns).
- `src/vscode/annotate.ts` (`Annotator`) draws them as `before` decorations, one decoration type per age level, with a hover holding command links (show in log, show changes, annotate previous revision). Old revisions open through the read-only `k-git-revision:` document scheme.
- `src/vscode/fileCommands.ts` registers the per-file commands (annotate, show history, history for selection, compare with HEAD, compare with branch or tag, roll back). They sit in a "K-Git" submenu of the editor, editor-tab and explorer context menus; annotate and show history are also in the editor title "…" menu.
- File history is the log with `LogFilters.path` (`--follow` for a single file); history for a selection adds `LogFilters.lines` (`git log -L`, current branch only).

### Multiple repositories and settings
- Every controller works on `repos.active`. Sidebar and log send `loadRepositories`; when there is more than one, `shared/RepositorySwitcher.tsx` shows a switch button, and `selectRepository` (handled in the `Controller` base class) changes the active repository and refreshes everything. File commands switch to the repository that contains the file.
- Throw `Cancelled` (from `Controller.ts`) when the user declines a confirmation and the webview must know the request did not happen (the commit box keeps its text); it is reported as a failed request without an error popup.
- Settings (`package.json` → `host.setting`; keys are prefixed `K-Git.` because the settings page shows the prefix as the category name): `uiStyle`, `maxLogEntries`, `showAllBranches`, `dateFormat`, `updateMethod`, `protectedBranches`, `autoFetchInterval`, `repositoryScanDepth`, `commitMessage.subjectLimit`, `commitMessage.blankLineAfterSubject`.

### i18n
- Source strings are English: `t('Merged {0}', name)` from `src/i18n.ts` (webview: `shared/i18n.ts`). Chinese lives in `src/i18n.zh-cn.ts`, keyed by the English text.
- `npm test` fails if a `t('...')` string has no Chinese entry or the table has unused entries.
- `package.json` contributions use `package.nls.json` / `package.nls.zh-cn.json`.
- The webview language comes from `<html lang>`, set by `webviewHelper` from `vscode.env.language`.

### Extension ↔ Webview communication
- `WebviewMessage` — webview → extension. `ExtensionMessage` — extension → webview. Both in `src/git/types.ts`.
- Every webview posts `{ type: 'ready' }` on mount; the controller answers by calling `refresh()`. Do not push data to a webview before it is ready.
- `request(msg)` in the webview resolves/rejects when the controller finishes handling that message.

### Tests
- `scripts/fixtures/build.ts` — builds fixture repos per scenario (linear, branchy, worktree, dirty, conflict, mergeMixed, mergeLong, deleteConflict, encodingConflict, crlf, renames, stash, detached, rebaseInProgress, submodule, nested, playground…).
- `test/git.test.ts`, `test/changes.test.ts` — git layer against real fixture repos. `test/controllers.test.ts` — controllers with a fake `Host`. `webview-ui/src/**/*.test.ts` — pure webview logic (e.g. `diff/chunks.test.ts`, `merge/merge3.test.ts`).
- Fix a defect by first adding a failing test.

### Roadmap
The feature plan was implemented phase by phase. Done: phase 0 (foundation), phase 1 (design system, i18n), phase 2 (commit panel), phase 3 (CodeMirror diff viewer, per-chunk commit). phase 4 (log), phase 5 (branch tree with search and favorites, push / pull / update project / fetch, stash, tags, status-bar branch switcher), phase 6 (three-pane merge editor, accept yours / theirs per file), phase 7 (interactive rebase editor, undo / reword / fixup / squash / drop from the log), phase 8 (annotate, file and selection history, compare with branch, file context menus), phase 9 (repository switcher, settings, docs, packaging). Not done yet: one commit panel grouping the changes of all repositories (only a switcher exists); ignore-whitespace toggle and "open in native diff" (phase 3); branch tree inside the log panel; a rich push dialog (currently a pick list showing target, commit count and the first commit subjects); cancelling long operations; in the merge editor: word-level highlighting inside conflicts, connector shapes between panes, and a switch for auto-applying non-conflicting changes (always on now). Phases 2–6 were checked in Cursor with left clicks only; right-click menus, typing and the Chinese UI were checked only in the browser harness. Phase 7 could not be clicked through in Cursor (its entry points are right-click menus); it was checked in the harness and by running the rebase with Cursor's executable as the todo editor. Phase 8 was checked in Cursor through the editor title menu (annotate, hover links, previous revision, file history); the context submenu was not clicked. All planned phases are done; what is left is the "not done yet" list above.
