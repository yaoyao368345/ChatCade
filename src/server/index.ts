import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer, type Icon } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import {
  OpenAIExtensions,
  type OpenAIUiResourceMetadata,
  type OpenAIUiToolMetadata,
} from "@openai/mcp-extensions/server";
import { z } from "zod";
import { OPEN_TOOL_NAME, SUDOKU_DIFFICULTIES, UI_RESOURCE_URI, type OpenToolResult } from "../shared/index";

const distDir = dirname(fileURLToPath(import.meta.url));
const appPath = join(distDir, "app.html");
const assetsDir = join(distDir, "..", "assets");

function loadSvgIcon(file: string, theme: "light" | "dark"): Icon {
  const iconPath = join(assetsDir, file);
  try {
    const svg = readFileSync(iconPath, "utf8");
    return {
      src: `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`,
      mimeType: "image/svg+xml",
      sizes: ["any"],
      theme,
    };
  } catch (cause) {
    const error = new Error(`Cannot read ChatCade icon from ${iconPath}.`, { cause });
    console.error(error);
    throw error;
  }
}

const appIcons: Icon[] = [
  loadSvgIcon("icon.svg", "light"),
  loadSvgIcon("icon-dark.svg", "dark"),
];

const difficultySchema = z.enum(SUDOKU_DIFFICULTIES);
const inputSchema = z.object({
  game: z.enum(["minesweeper", "sudoku"]).optional(),
  difficulty: z.string().optional(),
});

function createServer() {
  const server = new McpServer({ name: "chatcade", title: "ChatCade", version: "0.1.0", icons: appIcons });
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

  const toolConfig = {
    title: "ChatCade",
    description: "Open ChatCade, optionally selecting a game and difficulty.",
    inputSchema,
    icons: appIcons,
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
  };

  registerAppTool(server as unknown as Parameters<typeof registerAppTool>[0], OPEN_TOOL_NAME, toolConfig, ({ game, difficulty }) => {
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
