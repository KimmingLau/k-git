# K-Git 插件 UI 布局

## 布局图

```
┌─────────────────────────────────────────────────────────────┐
│  VSCode Editor Area (非插件部分)                              │
│                                                             │
│  ┌──────────────────────────────────────────────────────┐  │
│  │  GitLog Panel (WebviewPanel — 独立窗口/Tab)           │  │
│  │                                                      │  │
│  │  ┌─────────────────────────────────────────────────┐ │  │
│  │  │  FilterBar (分支过滤、关键词搜索)                  │ │  │
│  │  │  [Branch▼] [Author] [🔍 Search]                  │ │  │
│  │  ├────────────────┬────────────────────────────────┤ │  │
│  │  │ BranchSidebar  │  CommitList                    │ │  │
│  │  │                │  ┌──────────────────────────┐  │ │  │
│  │  │ ○ main         │  │ GraphCanvas (画布)        │  │ │  │
│  │  │ ○ develop      │  │  • 提交节点 (commit dot)  │  │ │  │
│  │  │ ○ feature/x    │  │  • 连线 (边)              │  │ │  │
│  │  │                │  │                          │  │ │  │
│  │  │                │  │ CommitDetail (右侧详情)   │  │ │  │
│  │  │                │  │  hash / author / date    │  │ │  │
│  │  │                │  │  message / file list     │  │ │  │
│  │  │                │  └──────────────────────────┘  │ │  │
│  │  └────────────────┴────────────────────────────────┘ │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                             │
│  ┌──────────────────────────────────────────────────────┐  │
│  │  DiffPanel (WebviewPanel — 打开文件 diff 时出现)       │  │
│  │  ┌──────────────────────────────────────────────┐    │  │
│  │  │  NavBar: [↑] [↓] [✏] 1/3                    │    │  │
│  │  ├───────────────────┬──────────────────────────┤    │  │
│  │  │  Left (旧版本)     │  Right (新版本)           │    │  │
│  │  │  行号 | gutter |  │  行号 | gutter | 代码     │    │  │
│  │  │  ☑ [✕] 代码      │  ☑ [✕] 代码              │    │  │
│  │  │  context 行       │  context 行               │    │  │
│  │  │  ... (每 chunk)   │  ...                      │    │  │
│  │  └───────────────────┴──────────────────────────┘    │  │
│  │  ←──────────── 水平滚动条 (同步左右) ────────────→    │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                             │
│  ┌──────────────────────────────────────────────────────┐  │
│  │  MergePanel (WebviewPanel — 冲突文件时出现)            │  │
│  │  ┌──────────────────────────────────────────────┐    │  │
│  │  │  Toolbar: [↑] [↓] 1/2  FileName  [Apply]    │    │  │
│  │  ├──────────┬──────────────┬────────────────────┤    │  │
│  │  │  Ours    │  Result      │  Theirs             │    │  │
│  │  │ (HEAD)   │ (中间编辑区) │  (incoming)         │    │  │
│  │  │          │              │                     │    │  │
│  │  │  冲突行  │  [取左][取右]│  冲突行              │    │  │
│  │  │  context │  已解决可编辑│  context             │    │  │
│  │  └──────────┴──────────────┴────────────────────┘    │  │
│  │  ←──────────── 水平滚动条 (三栏同步) ──────────────→  │  │
│  └──────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘

┌──────────────────────────┐
│  Sidebar (左侧栏, 常驻)   │
│                          │
│  ▾ Commit                │  ← section-header
│  ┌────────────────────┐  │
│  │ file-list-area     │  │  ← 高度可拖拽
│  │  ▾ ⚠ Conflicts     │  │    ConflictGroup
│  │    U file1.txt     │  │    ConflictFileRow
│  │  ▾ ☑ Changes  3f   │  │    FileGroup "Changes"
│  │    ☑ M main.ts     │  │    TrackedFileRow
│  │    ☐ M utils.ts    │  │
│  │  ▾ ☐ Unstaged  2f  │  │    FileGroup "Unstaged"
│  │    ☐ ? newfile.ts  │  │    UnversionedFileRow
│  └────────────────────┘  │
│  ────────── ↕ ─────────  │  ← inner-resize-handle
│  ┌────────────────────┐  │
│  │ commit-form        │  │
│  │  [Commit Message…] │  │    textarea
│  │  □Amend □Sign-off  │  │
│  │  [Commit & Push]   │  │
│  │  [Commit ▶]        │  │
│  └────────────────────┘  │
│                          │
│  ──────── (拖拽分隔线) ── │  ← resize-handle (outer)
│                          │
│  ▾ Branches        [↓]  │  ← BranchSection
│  LOCAL BRANCHES          │    GroupLabel
│  ★ develop  ↑1          │    BranchRow (current)
│  ⎇ main                 │    BranchRow
│  REMOTE BRANCHES         │    GroupLabel
│  ⎇ origin/main          │    BranchRow (remote)
└──────────────────────────┘
```

## 组件速查表

| 组件 | 文件 | 说明 |
|---|---|---|
| `App` (sidebar) | `sidebar/App.tsx` | 外层容器，管理 outer resize |
| `CommitSection` | `sidebar/CommitSection.tsx` | 上半部分，包含文件列表 + commit 表单 |
| `ConflictGroup` | CommitSection 内 | 冲突文件组 |
| `FileGroup` | CommitSection 内 | Changes / Unstaged 分组头 |
| `TrackedFileRow` | CommitSection 内 | Changes 中每一行文件 |
| `UnversionedFileRow` | CommitSection 内 | Unstaged 中每一行文件 |
| `inner-resize-handle` | CommitSection 内 | ↕ 文件列表与 commit form 之间 |
| `BranchSection` | `sidebar/BranchSection.tsx` | 下半部分，分支列表 |
| `BranchRow` | BranchSection 内 | 每一行分支 |
| `ContextMenu` | BranchSection 内 | 右键菜单 |
| `DiffPanel` / `DiffViewer` | `diff/App.tsx`, `diff/DiffViewer.tsx` | 并排 diff 查看器 |
| `MergePanel` | `merge/App.tsx` | 三栏合并编辑器 |
| `GitLogPanel` | `gitlog/App.tsx` + 子组件 | 提交图谱 |
