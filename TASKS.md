# ChatCade 任务清单（TASKS.md）

> 按 `PRD.md` 与 `TechStack.md` 顺序串行执行，逐条完成「Codex 编码 → 本地验证 → Codex Reviewer 审查 → 勾选提交」闭环。

## 环境核实与 Advisor（节点 a）前置结论

- **Codex 调用通道（信息不足/环境差异记录）**：当前宿主环境未挂载 `codex` MCP Server，已核实本地安装 `codex-cli 0.172.0`（支持 `codex exec` 与 `codex exec resume <thread_id>`）。
  - 假设与推荐方案：使用 `codex exec --json` 替代 `codex` MCP 工具、使用 `codex exec resume <thread_id> --json` 替代 `codex-reply`，保持模型与参数完全一致：
    - Executor：`-m gpt-6.2-sol`（不可用时回退 `gpt-6.1-terra`），`-s workspace-write`，`-c model_reasoning_effort=medium`，`-C D:\Project\ChatCade`。
    - Reviewer：`-m gpt-6.2-astra`，`-s read-only`，`-c model_reasoning_effort=high`，`-C D:\Project\ChatCade`，`--ephemeral`。
- **依赖版本与跨平台约束（已由 Advisor 核实）**：
  - 锁定 `"@modelcontextprotocol/ext-apps": "^1.7.5"`、`"zod": "^4.2.0"`、`"vite": "^7.3.0"`、`"@vitejs/plugin-react": "^5.1.0"`、`"vite-plugin-singlefile": "^2.3.0"`、`"vitest": "^4.0.0"`，并在 `pnpm-workspace.yaml` 设置 `allowBuilds.esbuild: true`（适配 pnpm v11，无任何 `node-gyp`/`binding.gyp` 原生依赖）。
  - **Node 版本范围区分（信息核实）**：打包后的插件运行时 `dist/server.js` 遵循 `TechStack.md §1` 兼容 Node `>=22`（esbuild `target: "node22"`）；仓库开发/构建/测试工具链受 `pnpm@11.25.0`（`>=22.13`）、`vite@7.3.8`（`>=22.12.0`）与 `vitest@4.1.12`（`^22.0.0 || >=24.0.0`）共同约束，`package.json` 的 `engines.node` 声明为 `"^22.13.0 || >=24.0.0"`（`22.13.0` 下限来自 pnpm）。
  - **SDK `.d.ts` 实测核对结论（T01 已读取 `node_modules` 验证）**：
    - `@modelcontextprotocol/server@2.4.0`：`.` 导出 `McpServer`；`./stdio` 导出 `serveStdio(factory, options?)` 与 `StdioServerTransport`。
    - `@modelcontextprotocol/ext-apps@1.7.5`：`.` 导出 `App`、`applyDocumentTheme`、`applyHostStyleVariables`、`RESOURCE_MIME_TYPE`（`"text/html;profile=mcp-app"`），`App` 支持 `ontoolresult` 与 `addEventListener("hostcontextchanged", ...)` 及 `connect()`；`./server` 导出 `registerAppTool`、`registerAppResource`、`RESOURCE_MIME_TYPE`（运行时直接调用 `server.registerTool` / `server.registerResource` 并归一化 `_meta.ui.resourceUri` 与 `_meta["ui/resourceUri"]`；类型上 `registerAppTool` 参数 `server` 类型取自 `@modelcontextprotocol/sdk/server/mcp.js`，T07 调用时需核对与 v2 `McpServer` 的类型兼容）。
    - `@openai/mcp-extensions@0.2.1`：`./server` 导出 `OpenAIExtensions`（`new OpenAIExtensions(server: McpServer)`）、`OpenAIUiToolMetadata`、`OpenAIUiResourceMetadata`；`./app` 导出 `OpenAIExtensions`（`new OpenAIExtensions(app: App)`）；`./app/styles.css` 映射到 `./styles.css`（含 `.cursor-interaction` 与 host CSS 变量）。
  - `.gitignore` 保留 `pnpm-lock.yaml` 入库，供三端 CI `pnpm install --frozen-lockfile` 使用。
  - `vitest.config.ts` 必须排除 `tests/e2e/**`；`tsconfig.json` 配置 `strict: true`、`jsx: "react-jsx"`、`types: ["vite/client"]`（或含 CSS 模块类型）。
  - `storage.ts` 支持可选注入 `Storage` 参数（默认读 `globalThis.localStorage`），单元测试零 `jsdom` 依赖；数独撤销/重做栈使用纯 JSON 结构且单步原子恢复填数与清理掉的笔记。
  - `chatcade.open` `structuredContent` 契约：空参 `{}` 不覆盖本地持久化（首次默认扫雷初级）；显式 `game` / `difficulty` 做合法性校验后覆盖当前视图。
  - AC-05 外链资源断言针对加载语法（`<script src=`、`<link ... href=`、`<img src=`、`url(http`、`@import` 等）而非误杀 SVG namespace 或 React 文档字符串，并在 T08 Playwright 中通过 `page.on("request")` 双重断言零外部域名请求。

---

## 任务清单

- [x] **T01：项目工程脚手架与跨平台基础配置**
  - 目标：创建 `.gitattributes`（强制 LF）、`.gitignore`（不忽略 `pnpm-lock.yaml`）、`package.json`（含 `dev`、`build`、`typecheck`、`test`、`test:e2e`、`check` 及 TechStack 核心依赖，锁定 `@modelcontextprotocol/ext-apps: ^1.7.5` 与 `zod: ^4.2.0`，严禁 `node-gyp` 原生依赖）、`tsconfig.json`（`strict: true`、`jsx: "react-jsx"`）、`vite.config.ts`（`vite-plugin-singlefile`）、`vitest.config.ts`（排除 `tests/e2e/**`）、`playwright.config.ts`（`http://127.0.0.1:<port>/app.html`）、`src/shared/index.ts`（仅放稳定核心游戏/难度常量与协议类型，无未用死代码）。
  - 验收：`pnpm install` 成功，无 `node-gyp` 原生编译依赖，读取并记录三个 MCP/OpenAI SDK 的实际 `.d.ts` 导出，`pnpm typecheck` 通过。

- [x] **T02：扫雷纯逻辑引擎与单元测试（AC-01）**
  - 目标：实现 `src/engines/minesweeper.ts`（零 DOM/React 依赖：Easy 9×9/10、Medium 16×16/40、Hard 16×30/99；首击安全 8 邻域无雷；BFS 泛洪展开；标旗保护；和弦快开与标错判负；剩余雷数支持负数；胜负判定自动标雷/展示踩中雷与错旗；支持确定性随机种子以便测试）及 `tests/unit/minesweeper.test.ts`。
  - 验收：`pnpm typecheck` 与 `vitest run tests/unit/minesweeper.test.ts` 全部通过。

- [x] **T03：数独纯逻辑引擎与单元测试（AC-02）**
  - 目标：实现 `src/engines/sudoku.ts`（零 DOM/React 依赖：Easy/Medium/Hard 三档；支持确定性 seed 动态生成终盘并挖空；位掩码 + MRV 回溯计数求解器严格校验唯一解且毫秒级完成；格态区分 given/player；填数与候选数笔记模式；填数自动清理同行/列/3×3 宫笔记；实时冲突检测；纯 JSON 完整撤销/重做栈且单步原子恢复笔记；判胜）及 `tests/unit/sudoku.test.ts`。
  - 验收：`pnpm typecheck` 与 `vitest run tests/unit/sudoku.test.ts` 全部通过。

- [x] **T04：本地持久化模块与单元测试（PRD §3.4）**
  - 目标：实现 `src/app/storage.ts`（版本化 `localStorage` 存储上次游戏与难度、扫雷棋局与各难度最佳用时、数独棋局含笔记与撤销/重做栈及各难度最佳用时；支持可选注入 `Storage` 对象；数据损坏/非法/版本不匹配时通过 `console.error` 显式报错并重置为干净初始态）及 `tests/unit/storage.test.ts`。
  - 验收：`pnpm typecheck` 与 `vitest run tests/unit/storage.test.ts` 全部通过。

- [!] **T05：前端外壳、MCP Host 桥接、主题样式与扫雷界面（PRD §2.3, §3, §4）**
  - 目标：依据 `node_modules` 实际 `.d.ts` 实现 `src/app/bridge.ts`（接入 `@modelcontextprotocol/ext-apps` 的 `App`、`applyDocumentTheme`、`applyHostStyleVariables` 与 `@openai/mcp-extensions/app` 的 `OpenAIExtensions`；`connect()` 前先注册 `ontoolresult` 与 `hostcontextchanged`；独立浏览器/`?standalone=1` 降级；遵循 `chatcade.open` 空参不覆盖持久化、显式参数覆盖契约），`src/app/index.html`、`src/app/main.tsx`、`src/app/App.tsx`、`src/app/styles.css`（引入 `@openai/mcp-extensions/app/styles.css`、仅系统字体、`cursor-interaction`、`>=320px` 窄屏适配、扫雷高级棋盘内部横向滚动无外层溢出）、`src/app/components/HeaderBar.tsx`、`src/app/components/MinesweeperView.tsx`（右键/`Shift+左键`/`Alt+左键`/显式挖开-标旗开关、和弦、计时暂停恢复、最佳用时、失败“再来一局”提示、自动持久化恢复）。
  - 验收：`pnpm typecheck`、`pnpm exec vite build` 与 165 项单元测试均通过；第 5 轮 Review 仍未通过，按上限标为 `[!]` 后推进。
  - 未决问题（第 5 轮 Reviewer 提出）：
    1. 多面板场景下旧局计时键（`chatcade.minesweeper.timer.v1`）写入会覆盖同 key 下新局的计时记录（`src/app/storage.ts:345-352`）。
    2. 多面板场景下旧实例仅切换游戏 Tab 时会连带写回旧的难度偏好，可能与另一实例刚切换的棋盘难度不一致（`src/app/App.tsx:89-92`、`src/app/storage.ts:329-335`）。
    3. 多面板同时打开同一棋局时，旧面板对另一格标旗会基于旧快照覆盖另一面板先标的旗（`src/app/App.tsx:110-113`、`src/app/storage.ts:338-342`）。
    4. 无跨窗口原子锁的 `localStorage` 读写交错下，较慢最佳用时可能覆盖同时写入的较快纪录（`src/app/storage.ts:364-373`）。
    5. 标旗模式下单击已翻开数字格当前返回无操作（按第 1 轮 Review 修复要求阻止标旗模式误触和弦），第 5 轮 Reviewer 提出普通单击已翻开数字格应允许触发和弦（`src/app/components/MinesweeperView.tsx:73-78`）。

- [!] **T06：数独界面与全键盘/笔记/冲突/撤销重做交互（PRD §3.5, §5）**
  - 目标：实现 `src/app/components/SudokuView.tsx` 并完整接入 `src/app/App.tsx`（清除 T05 临时占位；初始格加粗锁定、玩家格可改擦、填数/笔记模式切换与 `N` 键、行列宫高亮与同数字高亮、实时冲突标红、底部 `1-9` 与擦除虚拟键盘、全交互控件含 `cursor-interaction`、实体键盘 `1-9`/`Backspace`/`Delete`/`0`/方向键/`Cmd/Ctrl+Z`/`Cmd/Ctrl+Shift+Z`/`Ctrl+Y`、计时暂停恢复、判胜锁定与最佳用时、持久化恢复）。
  - 验收：`pnpm typecheck`、`pnpm exec vite build` 与 204 项单元测试均通过；第 5 轮 Review 仍未通过，按上限标为 `[!]` 后推进。
  - 未决问题（第 5 轮 Reviewer 提出，均为注入单分区 `localStorage` 读写故障后的极端场景）：
    1. 数独存档分区读取抛错（`undefined`）时从扫雷切入数独，在内存生成临时新盘而未显示读取失败告警，且后续读错期间落子被丢弃（`src/app/App.tsx:171-189`、`src/app/sudokuMove.ts:17`）。
    2. 切换数独难度时若棋盘分区写入成功但偏好分区（`chatcade.prefs.v1`）写入失败，刷新后难度选择器与实际棋盘难度不一致（`src/app/App.tsx:189-191,253-255`、`src/app/storage.ts:335-338,359-363`）。
    3. 本地数独胜局仅最佳用时分区写入失败，若用户在点击重试前刷新页面，重载后 `pendingSudokuBest` 归空导致无法自动补记该胜局缺失的最佳用时（`src/app/App.tsx:26-29,151-157,192`）。
    4. 跨进程极短时间窗口并发 `localStorage` 读改写（无同步跨进程锁）按 Advisor（节点 b）决策保持同步 RMW 防止面板立即关闭丢步。

- [!] **T07：stdio MCP Server、构建脚本与协议集成测试（AC-03, AC-04, AC-05）**
  - 目标：依据 `node_modules` 实际 `.d.ts` 实现 `src/server/index.ts`（`serveStdio`、`McpServer`、`OpenAIExtensions`、`registerAppResource` 注册 `ui://chatcade/app` 与 `RESOURCE_MIME_TYPE`、`registerAppTool` 注册 `chatcade.open` 含 `thread`+`global` entrypoints 与 zod schema，支持 `{}` 与带参返回 `structuredContent`；`fileURLToPath(import.meta.url)` + `node:path` 读取同目录 `app.html`；禁用 `console.log`，日志走 `console.error`）、`scripts/build.mjs`（构建 `dist/app.html` 并清理旧 `dist/index.html`，以 `esbuild` `target: "node22"` 打包 `dist/server.js`，并按资源加载语法校验 `dist/app.html` 零外部 `http://`/`https://` 引用）、`tests/integration/mcp-server.test.ts`（`spawn(process.execPath, ...)` 真实 `stdio` JSON-RPC 集成测试，兼容 `\r\n` 并确保子进程清理，校验 `initialize`、`tools/list`、`tools/call`、`resources/read`、`stdout` 纯净度及 `dist/app.html` 自包含性）。
  - 验收：`pnpm typecheck && pnpm build && pnpm test`（269 项测试）全部通过，AC-03 / AC-04 零缺陷；第 5 轮 Review 因 `assertSelfContained` 对合成 `<script type="importmap">` 静态边界未过审，按上限标为 `[!]` 后推进。
  - 未决问题（第 5 轮 Reviewer 提出，均针对 `scripts/build.mjs` 静态校验器对合成 `importmap` 样例的处理，实际构建产物 `dist/app.html` 本身不含 `importmap` 且已通过自包含校验）：
    1. 立即执行 `import()` 位于后置 `<script type="importmap">` 之前时，静态校验器未按文档先后顺序限制生效映射（`scripts/build.mjs:135-136,158-161`）。
    2. `importmap` 映射到 `data:text/javascript,...` 内联模块时，未递归检查该 `data:` 模块正文内部的静态外部依赖（`scripts/build.mjs:92-101,158-161`）。
    3. `importmap` 前缀别名（如 `"inline/": "data:text/javascript,0/"`）仅做字符串前缀匹配，未校验拼接后缀后的 `URL.canParse` 可解析性（`scripts/build.mjs:158-160`、`tests/integration/mcp-server.test.ts:277-281`）。

- [x] **T08：Playwright 端到端与响应式布局测试（AC-06, AC-07, AC-08）**
  - 目标：实现 `tests/e2e/chatcade.spec.ts`，通过本地静态/预览服务测试 `dist/app.html`，覆盖扫雷端到端交互（翻格、标旗、模式切换、新局、刷新恢复）、数独端到端交互（填数、笔记模式、冲突标红、撤销、刷新恢复）、`320px` 与 `360px` 窄屏及宽屏（含扫雷高级）无外层水平溢出断言，以及 `page.on("request")` 零外网请求断言。
  - 验收：`pnpm test:e2e` 全部通过。

- [x] **T09：插件打包清单、双主题图标、三端 CI 与完整性校验（AC-09, AC-10）**
  - 目标：创建 `.mcp.json`、`.codex-plugin/plugin.json`、`.agents/plugins/marketplace.json`、`assets/icon.svg`、`assets/icon-dark.svg`、`.github/workflows/ci.yml`（Ubuntu/macOS/Windows + Node 22 + pnpm，Linux 用 `--with-deps` 安装 Chromium）及 `tests/unit/manifest.test.ts`（校验插件清单字段、资源路径存在性、无 `node-gyp` 原生依赖、`.gitattributes` 与 CI 配置完整性）。
  - 环境记录：Windows 下 Codex `workspace-write` 沙箱将 `.agents/` 设为只读保护，`.agents/plugins/marketplace.json` 内容由 Codex Executor 生成并由主控原样落盘（UTF-8 无 BOM + LF），随后纳入完整 `git diff` 经 Codex Reviewer 审查并通过全量 `pnpm check`。
  - 验收：`pnpm check` 全量通过，第 3 轮 Review 过审。
