# K-Git

VS Code 扩展：增强 Git 使用体验（Git Log 图、分支管理、三路合并编辑器等）。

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

当前仓库未配置自动化单元测试脚本，可通过下列方式做检查与手动验证。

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
| `npm run package` | 打 `.vsix` 包 |
