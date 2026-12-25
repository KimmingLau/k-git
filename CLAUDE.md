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

### Debug in a real editor
`cursor --extensionDevelopmentPath=<repo> <folder>` (or F5 in VSCode). Note: if Cursor is not already running this also restores the previous session's windows as Extension Development Hosts.

## Architecture

Three layers. Only the outermost one imports `vscode`.

### Git layer — `src/git/` (no vscode dependency)
- **`GitRunner.ts`** — spawns `git` in a repo directory. `run`/`runBuffer`/`tryRun`; `write()` queues mutating commands so they never run concurrently.
- **`RepositoryManager.ts`** — discovers repositories (workspace folders, their direct subfolders, submodules) and tracks the active one. A `Repository` is `{ id, root, gitDir, name, git }`.
- **Domain modules** — plain functions taking a `GitRunner`: `status.ts`, `log.ts`, `branches.ts`, `commit.ts`, `remote.ts`, `merge.ts`. Parsers use NUL/control-character separated output (`-z`), never line-based porcelain.
- **`GraphLayout.ts`** — lane assignment for the commit graph.
- **`types.ts`** — the single source of types and IPC messages. `webview-ui/src/shared/types.ts` only re-exports it.

### Controllers — `src/controllers/` (no vscode dependency)
- **`host.ts`** — the `Host` interface: everything a controller needs from the environment (info/error, confirm, input, pick, progress, open file, settings, reveal/close view).
- **`Controller.ts`** — base class. `connect(sink)` / `receive(message)` / `refresh()`. Errors are reported through `Host.error` and an `operationResult`; messages carrying `requestId` get a `requestDone` reply.
- **`SidebarController`**, **`LogController`**, **`DiffController`**, **`MergeController`** — one per webview. **`App.ts`** wires them together.
- Confirmation and input dialogs are always shown by the host (`host.confirm` / `host.input`). Never use `confirm()` / `prompt()` in a webview: VSCode blocks them.

### VSCode glue — `src/extension.ts`, `src/vscode/`
- **`VscodeHost.ts`** — implements `Host` with VSCode dialogs and manages the diff/merge `WebviewPanel`s.
- **`webviews.ts`** — `connectWebview` and `ControllerViewProvider` (sidebar and bottom-panel views).
- **`extension.ts`** — activation, commands, file watchers (`.git` state files → refresh everything; worktree files → refresh status).
- **`src/utils/webviewHelper.ts`** — loads built HTML, rewrites asset paths, injects CSP and nonces.

### Webview (React + Vite) — `webview-ui/src/`
Four React apps, each with its own `index.html`, built into `dist/webview/src/<name>/`.

| App dir | Purpose |
|---|---|
| `sidebar/` | Commit panel, branch list |
| `log/` | Commit graph and history (bottom panel) |
| `diff/` | Diff viewer with hunk-level actions |
| `merge/` | 3-pane merge conflict resolution |
| `shared/` | `types.ts` re-export and VSCode API bridge (`vscodeApi.ts`: `postMessage`, `request`, `onMessage`) |

State is managed with **Zustand**. Large commit lists use **@tanstack/react-virtual**.

### Extension ↔ Webview communication
- `WebviewMessage` — webview → extension. `ExtensionMessage` — extension → webview. Both in `src/git/types.ts`.
- Every webview posts `{ type: 'ready' }` on mount; the controller answers by calling `refresh()`. Do not push data to a webview before it is ready.
- `request(msg)` in the webview resolves/rejects when the controller finishes handling that message.

### Tests
- `scripts/fixtures/build.ts` — builds fixture repos per scenario (linear, branchy, dirty, conflict, crlf, renames, stash, detached, rebaseInProgress, submodule, playground…).
- `test/git.test.ts` — git layer against real fixture repos. `test/controllers.test.ts` — controllers with a fake `Host`.
- Fix a defect by first adding a failing test.

### Roadmap
The IDEA-parity plan is being implemented phase by phase on `feature/idea-parity`. Phase 0 (foundation) is done; the webview UIs are still the pre-redesign ones.
