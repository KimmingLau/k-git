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

### Lint
```bash
npm run lint               # ESLint on src/
```

### Package
```bash
npm run package            # Generate .vsix with vsce
```

### Debug
Launch via VSCode's debug launcher (F5). No automated test suite exists — verification is manual.

## Architecture

The extension has two distinct layers that communicate via message passing:

### Extension Host (Node.js)
- **`src/extension.ts`** — Entry point. Initializes `GitService`, registers providers/panels, commands, and a `.git/` filesystem watcher for auto-refresh.
- **`src/git/GitService.ts`** — All git operations via `simple-git`. Returns typed objects (`CommitNode`, `StatusFile`, `BranchInfo`, etc.).
- **`src/git/GraphLayout.ts`** — Lane assignment algorithm for the commit graph visualization.
- **`src/git/types.ts`** — Canonical type definitions shared between extension and webview.
- **`src/providers/`** — `WebviewViewProvider` implementations (persistent panels): `SidebarProvider` (sidebar commit/branch UI) and `LogPanelProvider` (bottom panel log view). Also `DiffContentProvider` (custom `gitplus://` URI scheme serving file content at a given git ref).
- **`src/panels/`** — `WebviewPanel` implementations (ephemeral windows): `MergePanel` (3-way merge editor) and `DiffPanel` (diff viewer with hunk staging).
- **`src/utils/webviewHelper.ts`** — Loads built HTML, rewrites asset paths to webview URIs, injects CSP and nonces.

### Webview (React + Vite)
Seven separate React apps under `webview-ui/src/`, each with its own `index.html` entry point. Vite builds them into `dist/webview/<name>/`.

| App dir | Purpose |
|---|---|
| `sidebar/` | Commit staging, branch management |
| `gitlog/` (loaded by `main/`) | Log graph, commit history |
| `commit/` | Commit message composition |
| `branches/` | Branch listing and operations |
| `merge/` | 3-way merge conflict resolution |
| `diff/` | Diff viewer with hunk-level staging |
| `shared/` | Types mirror (`types.ts`) and VSCode API bridge (`vscodeApi.ts`) |

State is managed with **Zustand**. Large commit lists use **@tanstack/react-virtual** for virtualization.

### Extension ↔ Webview Communication
All IPC is message-based. Types are defined in `src/git/types.ts` (extension side) and mirrored in `webview-ui/src/shared/types.ts`:

- `ExtensionMessage` — extension → webview (data responses, refresh triggers)
- `WebviewMessage` — webview → extension (user actions, data requests)

Webview sends via `vscodeApi.postMessage()` and listens via `vscodeApi.onMessage()`. Extension handlers are in each Provider/Panel's `_handleMessage()` method.

### Key data flow
1. User action in webview → `postMessage(WebviewMessage)`
2. Provider/Panel receives → calls `GitService`
3. `GitService` runs git CLI via `simple-git` → returns typed result
4. Provider/Panel sends result back → `webview.postMessage(ExtensionMessage)`
5. Webview updates Zustand store → React re-renders
