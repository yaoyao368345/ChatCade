import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import { OpenAIExtensions } from "@openai/mcp-extensions/app";
import type { OpenToolResult } from "../shared";

function applyHostContext(ctx: McpUiHostContext): void {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

function parseOpenToolResult(content: unknown): OpenToolResult | null {
  if (content === undefined) return {};
  if (typeof content !== "object" || content === null || Array.isArray(content)) return null;

  const fields = content as Record<string, unknown>;
  const payload: OpenToolResult = {};
  if (Object.hasOwn(fields, "game")) {
    const { game } = fields;
    if (game !== "minesweeper" && game !== "sudoku") return null;
    payload.game = game;
  }
  if (Object.hasOwn(fields, "difficulty")) {
    const { difficulty } = fields;
    if (difficulty !== "easy" && difficulty !== "medium" && difficulty !== "hard") return null;
    payload.difficulty = difficulty;
  }
  return payload;
}

export function connectBridge(onToolOpen: (payload: OpenToolResult) => void): () => void {
  if (window.parent === window || new URLSearchParams(window.location.search).get("standalone") === "1") {
    return () => undefined;
  }

  const app = new App({ name: "chatcade", version: "0.1.0" }, {});
  new OpenAIExtensions(app);

  app.ontoolresult = (result) => {
    if (result.isError) {
      console.error("ChatCade: MCP tool returned an error", result);
      return;
    }
    const payload = parseOpenToolResult(result.structuredContent);
    if (payload === null) {
      console.error("ChatCade: invalid MCP tool structuredContent", result.structuredContent);
      return;
    }
    onToolOpen(payload);
  };
  app.addEventListener("hostcontextchanged", applyHostContext);

  let disposed = false;
  let started = false;
  // Let StrictMode clean up its probe before starting a handshake.
  queueMicrotask(() => {
    if (disposed) return;
    started = true;
    void app.connect().then(() => {
      if (disposed) return;
      const ctx = app.getHostContext();
      if (ctx) applyHostContext(ctx);
    }).catch((error: unknown) => {
      if (!disposed) console.error("ChatCade: MCP Host connection failed", error);
    });
  });

  return () => {
    disposed = true;
    app.ontoolresult = undefined;
    app.removeEventListener("hostcontextchanged", applyHostContext);
    if (started) {
      void app.close().catch((error: unknown) => console.error("ChatCade: MCP Host cleanup failed", error));
    }
  };
}
