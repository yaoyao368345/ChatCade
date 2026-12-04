<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/icon-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./assets/icon.svg" />
    <img src="./assets/icon.svg" alt="ChatCade" width="64" height="64" />
  </picture>
</p>

<h1 align="center">ChatCade</h1>

<p align="center">
  面向 ChatGPT 桌面端 / Codex 与 Antigravity（macOS / Linux / Windows）的纯本地轻量街机插件，内嵌<b>扫雷（Minesweeper）</b>与<b>数独（Sudoku）</b>，在等待模型思考或工具执行期间随时游玩且不阻塞对话。
</p>

<p align="center">
  <a href="https://github.com/yaoyao368345/ChatCade/actions/workflows/ci.yml">
    <img src="https://github.com/yaoyao368345/ChatCade/actions/workflows/ci.yml/badge.svg" alt="CI" />
  </a>
  <a href="https://github.com/yaoyao368345/ChatCade/releases/latest">
    <img src="https://img.shields.io/github/v/release/yaoyao368345/ChatCade" alt="Release" />
  </a>
</p>

---

## 界面预览

> 预览图支持随 GitHub 浅色 / 深色主题自动切换。

<table>
  <tr>
    <th align="center">扫雷（Minesweeper）</th>
    <th align="center">数独（Sudoku）</th>
  </tr>
  <tr>
    <td align="center" valign="top" width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="./assets/previews/minesweeper-dark.png" />
        <source media="(prefers-color-scheme: light)" srcset="./assets/previews/minesweeper-light.png" />
        <img src="./assets/previews/minesweeper-light.png" alt="ChatCade 扫雷界面预览" width="380" />
      </picture>
    </td>
    <td align="center" valign="top" width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="./assets/previews/sudoku-dark.png" />
        <source media="(prefers-color-scheme: light)" srcset="./assets/previews/sudoku-light.png" />
        <img src="./assets/previews/sudoku-light.png" alt="ChatCade 数独界面预览" width="380" />
      </picture>
    </td>
  </tr>
</table>

---

## 核心特性

- **纯本地运行**：通过本地 `stdio` MCP Server（`dist/server.js`）与自包含单文件 HTML（`dist/app.html`）运行，零云端后端、零外网资源请求、零 `node-gyp` 原生依赖。
- **双宿主多入口打开**：支持 ChatGPT 桌面端 / Codex（`thread`、`global`）与 Antigravity（`aux_pane`、`global`）侧边面板、全局侧边栏以及对话工具调用（`chatcade_open`）。
- **独立浏览器预览**：在非 MCP Host iframe 环境下自动降级为纯本地可玩模式，可直接通过浏览器或 Vite 开发服务器预览与调试。
- **响应式与窄屏适配**：重点适配 `>= 320px` 窄侧边面板与宽屏视图；扫雷高级（`16 × 30`）支持棋盘容器内部横向平滑滚动，不撑破外层页面。
- **宿主主题同步**：基于 `@openai/mcp-extensions/app/styles.css` 与 Host 上下文主题变量，自动跟随 Light / Dark 模式切换。
- **自动残局持久化与隔离降级**：每步有效操作自动写入 `localStorage`（保存当前游戏、难度、盘面状态与各难度最佳用时），数据损坏时向 `console.error` 报错并安全重置；在无法访问 `localStorage` 的隔离 iframe（如 Antigravity opaque-origin iframe）中自动降级为纯内存会话模式，确保扫雷与数独均可正常游玩。
- **三端一致支持**：同一套构建产物原生支持 macOS、Linux、Windows，全仓强制 LF 换行符且无 `.sh` / `.bat` / `.cmd` 包装脚本。

---

## 内置游戏与操作说明

### 扫雷（Minesweeper）

| 难度 | 规格 | 雷数 |
| --- | --- | --- |
| 初级（`easy`） | 9 × 9 | 10 |
| 中级（`medium`） | 16 × 16 | 40 |
| 高级（`hard`） | 16 × 30 | 99 |

- **核心规则**：首击格及 8 邻域保证无雷、空白格 BFS 自动泛洪展开、已标旗格不可直接翻开、数字格支持和弦快开（Chord）、首次点击后启动计时并在切换标签页或页面不可见时自动暂停。
- **多方式标旗**（适配桌面鼠标与 macOS 触控板）：
  - 鼠标左键翻开 / 和弦快开，鼠标右键点击标旗 / 取消标旗
  - `Shift + 左键` 或 `Alt + 左键` 标旗 / 取消标旗
- **规则提示浮层**：顶栏状态行最右侧提供 `?` 规则图标，悬停或点击即可查看当前游戏的玩法目标、数字规律与快捷操作。

### 数独（Sudoku）

- **三档难度与唯一解**：支持 `easy`、`medium`、`hard` 三档难度；纯本地动态生成终盘与题目，经回溯求解器严格校验**有且仅有唯一解**，并支持确定性随机种子（seed）。
- **填数与笔记**：支持切换**填数模式**与**候选数笔记模式**（点击开关或按 `N` 键）；填入确定数字时自动清理同行、同列、同 `3 × 3` 宫格内的对应笔记。
- **辅助高亮与冲突反馈**：选中格子时高亮所在行、列、`3 × 3` 宫格及全盘相同数字；存在行列宫冲突时实时标红提示。
- **快捷键与撤销重做**：
  - 数字键 `1`–`9` 填数，`Backspace` / `Delete` / `0` 擦除，方向键移动选中格，`N` 切换笔记模式（同时提供底部 `1`–`9` 与擦除虚拟按键）
  - 撤销：`Cmd/Ctrl + Z`
  - 重做：`Cmd/Ctrl + Shift + Z` 或 `Ctrl + Y`

---

## Quick Start（快速开始）

### 方式一：下载 Release 预构建包（推荐，免编译）

仅需本机已安装 **Node.js `>= 22`**（无需安装 `pnpm` 或执行构建），前往 [GitHub Releases](https://github.com/yaoyao368345/ChatCade/releases/latest) 下载 `chatcade-v0.1.0.zip`（或 `.tar.gz`），解压后按所用宿主任选以下一步即可生效：

#### 1. Antigravity

- **macOS / Linux**：
  ```bash
  mkdir -p ~/.gemini/config/plugins/chatcade
  unzip -o chatcade-v0.1.0.zip -d ~/.gemini/config/plugins/chatcade
  ```
- **Windows（PowerShell）**：
  ```powershell
  Expand-Archive -Path .\chatcade-v0.1.0.zip -DestinationPath "$env:USERPROFILE\.gemini\config\plugins\chatcade" -Force
  ```

放置完成后在 Antigravity 插件管理中启用 **ChatCade**，即可从右侧面板入口、全局侧边栏，或直接对话让助手打开。

#### 2. Codex / ChatGPT 桌面端

将压缩包解压到任意常驻目录（例如 `~/chatcade`），进入该目录执行：

```bash
codex plugin marketplace add .
codex plugin add chatcade@chatcade-local
```

安装后宿主会直接通过 `node ./dist/server.js` 启动本地插件，可在对话侧边栏或全局侧边栏打开游玩。

#### 3. 独立浏览器直接试玩

无需安装任何桌面客户端，解压后直接用浏览器双击打开 `dist/app.html` 即可离线游玩扫雷与数独。

---

### 方式二：从源码克隆与构建（开发 / 自定义）

#### 环境要求

- **Node.js**：`^22.13.0 || >=24.0.0`
- **pnpm**：`11`

#### 克隆、安装与构建

```bash
git clone https://github.com/yaoyao368345/ChatCade.git
cd ChatCade
pnpm install
pnpm build
```

构建脚本 `scripts/build.mjs` 会产出两个自包含产物：

- `dist/app.html`：由 Vite + `vite-plugin-singlefile` 内联打包的单文件前端（自动校验无外网引用）
- `dist/server.js`：由 esbuild 打包的 ESM Node `stdio` MCP Server

#### 本地浏览器热更新预览

```bash
pnpm dev
```

启动 Vite 开发服务（默认端口 `4173`），自动识别独立浏览器环境并跳过宿主握手直接进入可玩界面。

#### 从源码安装到本地桌面宿主

- **Codex / ChatGPT 桌面端**（在仓库根目录执行）：
  ```bash
  pnpm build
  codex plugin marketplace add .
  codex plugin add chatcade@chatcade-local
  ```
- **Antigravity**：
  ```bash
  git clone https://github.com/yaoyao368345/ChatCade.git ~/.gemini/config/plugins/chatcade
  cd ~/.gemini/config/plugins/chatcade
  pnpm install --frozen-lockfile && pnpm build
  ```

### 打开与游玩

- **侧边栏入口**：在任意对话侧边栏（`thread` / `aux_pane`）点击 **ChatCade**，等待模型输出时随时开局，不阻塞对话。
- **全局视图入口**：在宿主全局导航栏（`global`）点击 **ChatCade** 进入宽屏视图。
- **对话指令触发**：在对话中直接输入如“打开 ChatCade 扫雷中级”或“帮我开一局数独困难”，模型会自动调用 `chatcade_open`。
- **查看规则**：界面顶栏右侧提供 `?` 图标，鼠标悬停或点击即可查看扫雷九宫格数字含义与数独玩法说明。

---

## MCP 协议与入口契约

| 项 | 契约说明 |
| --- | --- |
| **传输通道** | 本地 `stdio`（`node ./dist/server.js`）；`stdout` 仅输出 JSON-RPC 帧，诊断日志输出至 `stderr` |
| **UI Resource** | `ui://chatcade/app`（MIME：`text/html;profile=mcp-app`，支持 `inline` 与 `fullscreen` 显示模式） |
| **Tool** | `chatcade_open`，支持入参 `{ game?: "minesweeper" \| "sudoku", difficulty?: "easy" \| "medium" \| "hard" }`；传入 `{}` 时恢复上次游玩的游戏与难度（默认扫雷 `easy`） |
| **Entrypoints** | `_meta["openai/ui"].entrypoints` 声明 `[{ type: "thread" }, { type: "global" }]`；`_meta["com.google.antigravity/ui"].entrypoints` 声明 `[{ type: "aux_pane", title: "ChatCade" }, { type: "global", title: "ChatCade" }]` |

---

## 脚本与测试验证

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 启动 Vite 本地预览服务（端口 `4173`） |
| `pnpm build` | 构建 `dist/app.html` 与 `dist/server.js` 并校验 HTML 自包含 |
| `pnpm typecheck` | 执行 `tsc --noEmit` 全量静态类型检查 |
| `pnpm test` | 运行 Vitest 单元测试与 `stdio` MCP Server 集成测试 |
| `pnpm test:e2e` | 运行 Playwright 无头 Chromium 端到端与窄屏布局测试 |
| `pnpm check` | 串联执行 `typecheck`、`build`、`test` 与 `test:e2e` |

首次运行 `pnpm test:e2e` 前需安装 Playwright Chromium：

```bash
# macOS / Windows
pnpm exec playwright install chromium

# Linux
pnpm exec playwright install --with-deps chromium
```

GitHub Actions（[`.github/workflows/ci.yml`](./.github/workflows/ci.yml)）在每一次 `push` 与 `pull_request` 时均会在 `ubuntu-latest`、`macos-latest`、`windows-latest` 三端矩阵上运行完整验证流水线。

---

## 目录结构

```text
ChatCade/
├── .agents/plugins/marketplace.json  # 本地插件市场清单
├── .codex-plugin/plugin.json         # ChatGPT 桌面端插件清单
├── .github/workflows/ci.yml          # Linux / macOS / Windows 三端 CI
├── .gitattributes                    # 全仓 LF 换行约束
├── .mcp.json                         # Codex stdio MCP Server 启动配置
├── plugin.json                       # Antigravity 插件清单
├── mcp_config.json                   # Antigravity stdio MCP Server 启动配置
├── assets/
│   ├── icon.svg                      # 浅色主题图标（64×64）
│   ├── icon-dark.svg                 # 深色主题图标（64×64）
│   └── previews/                     # README 浅色 / 深色界面预览图
├── scripts/
│   └── build.mjs                     # 构建 dist/app.html 与 dist/server.js
├── src/
│   ├── shared/index.ts               # 共享常量与协议类型
│   ├── engines/
│   │   ├── minesweeper.ts            # 纯 TypeScript 扫雷引擎
│   │   └── sudoku.ts                 # 纯 TypeScript 数独生成与求解引擎
│   ├── server/index.ts               # stdio MCP Server 入口
│   └── app/                          # React 19 MCP App UI 与本地持久化
├── tests/
│   ├── unit/                         # 引擎、持久化、桥接与清单单元测试
│   ├── integration/                  # 真实子进程 stdio MCP 协议集成测试
│   └── e2e/                          # Playwright 端到端与窄屏布局测试
├── PRD.md                            # 产品需求与验收标准
├── TechStack.md                      # 技术栈与协议契约
└── AGENTS.md                         # 工程约束与开发规范
```
