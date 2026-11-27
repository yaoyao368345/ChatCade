# ChatCade 技术栈与架构契约（TechStack）

## 1. 运行时与跨平台工具链

- **Node.js**：`>= 22`（ESM 模式，`"type": "module"`）
- **包管理器**：`pnpm`
- **语言**：TypeScript `^5.x`（`strict: true`）
- **跨平台硬性约束**：
  - **严禁引入任何依赖 `node-gyp` 或 C++ 原生编译的包**，保证 macOS（Apple Silicon / Intel）、Linux（x64 / ARM64）、Windows（x64）开箱运行。
  - `.mcp.json` 直接调用 `node` 运行打包后的单文件 `./dist/server.js`，不编写 `.sh` / `.bat` / `.cmd` 包装脚本。
  - 服务端路径定位一律使用 `fileURLToPath(import.meta.url)` 与 `node:path`，禁止硬编码路径分隔符或绝对路径。
  - 根目录配置 `.gitattributes` 强制 `* text=auto eol=lf`。

---

## 2. 核心依赖清单

### 2.1 运行时与协议 SDK
- `@modelcontextprotocol/server`（`^2`）：提供 `McpServer` 与 `@modelcontextprotocol/server/stdio` 的 `serveStdio`。
- `@modelcontextprotocol/ext-apps`（`^1.7.5`）：
  - 服务端（`@modelcontextprotocol/ext-apps/server`）：`RESOURCE_MIME_TYPE`、`registerAppResource`、`registerAppTool`。
  - 前端（`@modelcontextprotocol/ext-apps`）：`App`、`applyDocumentTheme`、`applyHostStyleVariables`。
- `@modelcontextprotocol/sdk`（`^1`）：`@modelcontextprotocol/ext-apps` 所需 peer 依赖。
- `@openai/mcp-extensions`：
  - 服务端（`@openai/mcp-extensions/server`）：`OpenAIExtensions`、`OpenAIUiToolMetadata`、`OpenAIUiResourceMetadata`。
  - 前端（`@openai/mcp-extensions/app`、`@openai/mcp-extensions/app/styles.css`）：`OpenAIExtensions` 及桌面端原生样式表。
- `zod`：工具入参 schema 定义与校验。

> 实现前务必核对 `node_modules/@openai/mcp-extensions`、`node_modules/@modelcontextprotocol/server`、`node_modules/@modelcontextprotocol/ext-apps` 的实际类型定义（`.d.ts`）与版本导出，严禁凭记忆猜测 API 签名。

### 2.2 前端 UI 与构建
- **UI 框架**：`react`（`^19`）、`react-dom`（`^19`）+ 原生 CSS（配合 `@openai/mcp-extensions/app/styles.css`）。不引入额外组件库或图标库，SVG 图标内联编写。
- **前端打包**：`vite` + `@vitejs/plugin-react` + `vite-plugin-singlefile` → 产出单个自包含 HTML `dist/app.html`（所有 JS 与 CSS 内联，无外部请求）。
- **服务端打包**：`esbuild`（`platform: "node"`, `format: "esm"`, `bundle: true`）→ 产出 `dist/server.js`。

### 2.3 测试与质量保障
- **单元测试 & 协议集成测试**：`vitest`
- **端到端测试**：`@playwright/test`（无头 Chromium，配合 Vite preview / 静态服务测试 `dist/app.html`）

---

## 3. MCP 协议与 Entrypoints 契约

### 3.1 服务端启动与通道纪律
- 使用 `serveStdio` 启动，兼容双代 MCP 协议握手：
  ```ts
  import { McpServer } from "@modelcontextprotocol/server";
  import { serveStdio } from "@modelcontextprotocol/server/stdio";
  import { OpenAIExtensions } from "@openai/mcp-extensions/server";

  serveStdio(() => {
    const server = new McpServer({ name: "chatcade", version: "0.1.0" });
    new OpenAIExtensions(server);
    // 注册 resource 与 tool
    return server;
  });
  ```
- **STDIO 铁律**：`stdout` 专用于 JSON-RPC 帧通信。**服务端代码绝对禁止调用 `console.log`**，所有诊断日志必须通过 `console.error` 输出到 `stderr`。

### 3.2 UI Resource 注册
- **URI**：`ui://chatcade/app`
- **MIME Type**：`RESOURCE_MIME_TYPE`（`text/html;profile=mcp-app`）
- **内容**：启动/读取与 `dist/server.js` 同目录的 `dist/app.html`。
- **Metadata**：
  ```ts
  _meta: {
    "openai/ui": {
      preferredDisplayMode: "inline",
      availableDisplayModes: ["inline", "fullscreen"],
    } satisfies OpenAIUiResourceMetadata,
  }
  ```

### 3.3 Tool 与双宿主 Entrypoint 注册
- **工具名**：`chatcade_open`（兼容 Codex 与 Antigravity 的 `^[a-zA-Z0-9_-]{1,64}$` 校验规则）
- **入参 Schema**：
  ```ts
  z.object({
    game: z.enum(["minesweeper", "sudoku"]).optional(),
    difficulty: z.string().optional(),
  })
  ```
  - 当通过对话侧边面板或 Global entrypoint 打开时，宿主会传入空对象 `{}`，工具处理器必须正常返回可用初始状态（`structuredContent`）。
- **Metadata（`_meta`）**：
  ```ts
  _meta: {
    ui: { resourceUri: "ui://chatcade/app" },
    "openai/ui": {
      entrypoints: [
        { type: "thread" },
        { type: "global" },
      ],
    } satisfies OpenAIUiToolMetadata,
    "com.google.antigravity/ui": {
      entrypoints: [
        { type: "aux_pane", title: "ChatCade" },
        { type: "global", title: "ChatCade" },
      ],
    },
  }
  ```
- 若 `@openai/mcp-extensions` 的 `registerAppTool` 在实际版本中有细微字段差异，以 `node_modules` 中的 `.d.ts` 类型为准。

### 3.4 前端 Host 桥接与独立预览降级
- 在 `app.connect()` 之前先注册 `app.ontoolresult` 和 `app.addEventListener("hostcontextchanged", ...)`，避免错过首屏工具结果与宿主主题。
- 宿主主题同步：调用 `applyDocumentTheme` 与 `applyHostStyleVariables`。
- **独立预览降级**：当检测到运行在独立浏览器环境（如 `window.parent === window` 或 URL 带 `?standalone=1`）时，跳过阻塞性的 `app.connect()`，直接渲染可玩界面，保证开发预览与 Playwright E2E 顺畅执行。

---

## 4. 插件打包与跨平台清单规范

### 4.1 `.mcp.json`
```json
{
  "mcpServers": {
    "chatcade": {
      "command": "node",
      "args": ["./dist/server.js"],
      "cwd": "."
    }
  }
}
```

### 4.2 `.codex-plugin/plugin.json`
- 声明 `name: "chatcade"`、`version`、`description`、`mcpServers: "./.mcp.json"`。
- 设置本地执行标记：
  ```json
  "extensions": {
    "com.openai": {
      "requires_local_executor": true
    }
  }
  ```
- 配置 `interface`（`displayName: "ChatCade"`、`composerIcon`、`logo: "./assets/icon.svg"`、`logoDark: "./assets/icon-dark.svg"`、`capabilities: ["Interactive"]` 等）。

### 4.3 `.agents/plugins/marketplace.json`
- 在项目内提供本地 Marketplace 清单，指向当前插件根目录，支持用户通过 `codex plugin marketplace add .` 与 `codex plugin add chatcade@chatcade-local` 安装测试。

### 4.4 Antigravity 根目录清单（`plugin.json` 与 `mcp_config.json`）
- 在根目录提供 `plugin.json`（仅使用标准字段：`name`、`displayName`、`version`、`description`、`logo`、`repository`、`suggestedPrompts`）与 `mcp_config.json`（通过 `${PLUGIN_ROOT}/dist/server.js` 启动本地 `stdio` MCP Server），与 `.codex-plugin/` 并存互不干扰。

### 4.5 GitHub Actions 三端 CI（`.github/workflows/ci.yml`）
- 矩阵：`os: [ubuntu-latest, macos-latest, windows-latest]`，Node `22`，`pnpm`。
- 执行步骤：`pnpm install --frozen-lockfile` → `pnpm typecheck` → `pnpm build` → `pnpm test` → 安装 Chromium 并运行 `pnpm test:e2e`。

---

## 5. 标准目录结构

```text
ChatCade/
├── .agents/
│   └── plugins/
│       └── marketplace.json      # 本地测试 marketplace 清单
├── .codex-plugin/
│   └── plugin.json               # ChatGPT 桌面端插件清单
├── .github/
│   └── workflows/
│       └── ci.yml                # Linux / macOS / Windows 三端 CI
├── .gitattributes                # 强制 LF 换行
├── .gitignore
├── .mcp.json                     # Codex stdio MCP 启动配置
├── mcp_config.json               # Antigravity stdio MCP 启动配置
├── plugin.json                   # Antigravity 插件清单
├── AGENTS.md                     # AI 开发红线与协作规范
├── PRD.md                        # 产品需求与验收标准
├── TechStack.md                  # 技术栈与协议契约
├── package.json
├── tsconfig.json
├── vite.config.ts
├── vitest.config.ts
├── playwright.config.ts
├── assets/
│   ├── icon.svg
│   └── icon-dark.svg
├── scripts/
│   └── build.mjs                 # 同时构建 dist/app.html 与 dist/server.js
├── src/
│   ├── shared/                   # 共享常量、协议类型、storage schema
│   ├── engines/
│   │   ├── minesweeper.ts        # 纯扫雷引擎（零 DOM 依赖）
│   │   └── sudoku.ts             # 纯数独生成/求解/校验引擎（零 DOM 依赖）
│   ├── server/
│   │   └── index.ts              # stdio MCP Server 入口
│   └── app/
│       ├── index.html
│       ├── main.tsx
│       ├── App.tsx
│       ├── bridge.ts             # MCP App Host 桥接与独立预览降级
│       ├── storage.ts            # localStorage 读写与版本校验
│       ├── styles.css
│       └── components/
│           ├── HeaderBar.tsx
│           ├── MinesweeperView.tsx
│           └── SudokuView.tsx
└── tests/
    ├── unit/                     # 引擎与 storage 单元测试
    ├── integration/              # stdio MCP 子进程协议集成测试
    └── e2e/                      # Playwright 端到端交互与窄屏布局测试
```

---

## 6. 标准 Scripts 约定

`package.json` 必须提供以下 scripts：
- `dev`：启动 Vite 本地前端预览服务（默认独立模式可玩）。
- `build`：运行 `node ./scripts/build.mjs`，生成 `dist/app.html` 与 `dist/server.js`。
- `typecheck`：`tsc --noEmit`。
- `test`：运行 `vitest run`（覆盖 `tests/unit` 与 `tests/integration`，`integration` 测试前需先确保 `dist/` 已构建或自动依赖构建产物）。
- `test:e2e`：运行 `playwright test`。
- `check`：串联执行 `pnpm typecheck && pnpm build && pnpm test && pnpm test:e2e`。
