import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import {
  OpenAIExtensions,
  type OpenAIUiResourceMetadata,
  type OpenAIUiToolMetadata,
} from "@openai/mcp-extensions/server";
import { z } from "zod";
import { OPEN_TOOL_NAME, SUDOKU_DIFFICULTIES, UI_RESOURCE_URI, type OpenToolResult } from "../shared/index";

const appPath = join(dirname(fileURLToPath(import.meta.url)), "app.html");
const difficultySchema = z.enum(SUDOKU_DIFFICULTIES);
const inputSchema = z.object({
  game: z.enum(["minesweeper", "sudoku"]).optional(),
  difficulty: z.string().optional(),
});

function createServer() {
  const server = new McpServer({ name: "chatcade", version: "0.1.0" });
  new OpenAIExtensions(server);

  const resourceMeta = {
    "openai/ui": {
      preferredDisplayMode: "inline",
      availableDisplayModes: ["inline", "fullscreen"],
    } satisfies OpenAIUiResourceMetadata,
  };

  // ext-apps types use SDK v1 contexts; these callbacks only consume arguments shared with v2.
  registerAppResource(server as unknown as Parameters<typeof registerAppResource>[0], "ChatCade", UI_RESOURCE_URI, {
    mimeType: RESOURCE_MIME_TYPE,
    _meta: resourceMeta,
  }, async () => {
    let html: string;
    try {
      html = await readFile(appPath, "utf8");
    } catch (cause) {
      const error = new Error(`Cannot read ChatCade UI from ${appPath}. Run pnpm build to generate app.html.`, { cause });
      console.error(error);
      throw error;
    }
    return { contents: [{ uri: UI_RESOURCE_URI, mimeType: RESOURCE_MIME_TYPE, text: html, _meta: resourceMeta }] };
  });

  registerAppTool(server as unknown as Parameters<typeof registerAppTool>[0], OPEN_TOOL_NAME, {
    description: "Open ChatCade, optionally selecting a game and difficulty.",
    inputSchema,
    _meta: {
      ui: { resourceUri: UI_RESOURCE_URI },
      "openai/ui": {
        entrypoints: [{ type: "thread" }, { type: "global" }],
      } satisfies OpenAIUiToolMetadata,
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "ChatCade" },
          { type: "global", title: "ChatCade" },
        ],
      },
    },
  }, ({ game, difficulty }) => {
    const structuredContent: OpenToolResult = {};
    if (game !== undefined) structuredContent.game = game;
    if (difficulty !== undefined) {
      const parsed = difficultySchema.safeParse(difficulty);
      if (!parsed.success) {
        return {
          isError: true,
          content: [{ type: "text", text: `Invalid difficulty. Choose ${SUDOKU_DIFFICULTIES.join(", ")}.` }],
        };
      }
      structuredContent.difficulty = parsed.data;
    }
    return { structuredContent, content: [{ type: "text", text: "Opened ChatCade." }] };
  });

  return server;
}

serveStdio(() => createServer(), {
  onerror: (error) => console.error("ChatCade MCP server error:", error),
});
