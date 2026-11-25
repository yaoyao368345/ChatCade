# AGENTS.md — ChatCade 项目工程约束

## 1. 基线与事实原则
- 所有实现以根目录 `PRD.md` 和 `TechStack.md` 为唯一准绳。
- 调用 `@openai/mcp-extensions`、`@modelcontextprotocol/server`、`@modelcontextprotocol/ext-apps` 的 API 前，必须先阅读 `node_modules` 中的实际 `.d.ts` 或源码，禁止凭记忆猜测字段名或方法签名。
- 查不到依据时如实记录“信息不足”，把假设与推荐选项写入 `TASKS.md` 后继续执行，不向用户提问中断流程。

## 2. 范围与代码质量红线
- 只实现 `PRD.md` 明确要求的功能，禁止私自增加未要求的游戏、设置项、多余抽象层或预留扩展点。
- 单文件代码不超过 1000 行；禁止保留 dead code、未使用的导出或废弃的 v1/v2 兼容接口。
- 非必要不写注释；确需解释非显而易见原因时，单条注释不超过 1 行。
- `src/engines/` 下的扫雷、数独引擎必须保持纯 TypeScript 逻辑，严禁依赖 `window`、`document` 或 React。

## 3. 错误处理与通道红线
- 错误必须暴露，禁止用空 `catch` 块或静默兜底假数据掩盖异常（`localStorage` 损坏重置除外，且重置前必须 `console.error` 显式报错）。
- 修 Bug 必须定位并修复根因，不打临时补丁；两轮排查无果时补日志并求助 Advisor。
- **STDIO 协议铁律**：`src/server/` 下严禁使用 `console.log`，一切诊断信息必须写入 `stderr`（`console.error`），避免污染 JSON-RPC `stdout` 流。

## 4. 跨平台与目录安全红线
- 仅允许在当前项目目录内创建、修改、删除文件，禁止操作项目目录之外的任何路径。
- 临时测试或调试文件放项目内，用完立即删除，不得进入 `git commit`。
- 严禁引入需要 `node-gyp` 编译的原生二进制依赖。
- 服务端文件路径一律使用 `node:path` 与 `fileURLToPath(import.meta.url)`，保持 LF 换行符。

## 5. 工作流与验收纪律
- 串行开发：按 `PRD.md` 章节顺序在 `TASKS.md` 拆出清单后从上到下逐条完成，禁止新开 git 分支、worktree 或并行改代码。
- 改完必测：每条任务完成后必须先通过 `typecheck` 和相关测试，再进入 Review；最终交付前必须跑通全量 `pnpm check`。
- Review 上限：每条任务 Reviewer（只读）最多审查 5 轮；第 5 轮仍未通过则将条目在 `TASKS.md` 标为 `[!]`，写明未决问题后提交并推进下一条。
- Advisor 介入：只在拆完 `TASKS.md` 动手前、Reviewer 第 2 次打回时、排查 Bug 两轮无果时、全部完成输出验收表前 4 个节点咨询；若不采纳建议，在对应 commit message 写一句理由。
- 表达简洁：回复与文档使用短句，多用动词和名词，只陈述验证过的事实。
