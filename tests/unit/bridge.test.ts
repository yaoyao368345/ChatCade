import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { connectBridge } from "../../src/app/bridge";

type ToolResult = { structuredContent?: unknown; isError?: boolean };
const { capture } = vi.hoisted(() => ({
  capture: vi.fn<(app: { ontoolresult?: (result: ToolResult) => void }) => void>(),
}));

vi.mock("@modelcontextprotocol/ext-apps", () => ({
  App: class {
    ontoolresult?: (result: ToolResult) => void;
    constructor() { capture(this); }
    addEventListener() {}
    removeEventListener() {}
    connect = async () => undefined;
    close = async () => undefined;
    getHostContext = () => undefined;
  },
  applyDocumentTheme: vi.fn(),
  applyHostStyleVariables: vi.fn(),
}));
vi.mock("@openai/mcp-extensions/app", () => ({ OpenAIExtensions: class {} }));

describe("MCP tool results", () => {
  const onToolOpen = vi.fn();
  let disconnect: () => void;
  let logError: MockInstance<typeof console.error>;

  function notify(result: ToolResult) {
    const handler = capture.mock.lastCall?.[0].ontoolresult;
    if (!handler) throw new Error("Expected a registered tool result handler");
    handler(result);
  }

  beforeEach(() => {
    capture.mockClear();
    onToolOpen.mockClear();
    vi.stubGlobal("window", { parent: {}, location: { search: "" } });
    logError = vi.spyOn(console, "error").mockImplementation(() => {});
    disconnect = connectBridge(onToolOpen);
  });

  afterEach(() => {
    disconnect();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    [undefined, {}],
    [{}, {}],
    [{ difficulty: "hard" }, { difficulty: "hard" }],
    [{ game: "sudoku", difficulty: "medium" }, { game: "sudoku", difficulty: "medium" }],
    [Object.assign(Object.create({ game: "chess" }), { difficulty: "hard" }), { difficulty: "hard" }],
  ])("accepts structured content %j", (structuredContent, expected) => {
    notify({ structuredContent });
    expect(onToolOpen).toHaveBeenCalledExactlyOnceWith(expected);
    expect(logError).not.toHaveBeenCalled();
  });

  it.each([
    [{ game: undefined, difficulty: "hard" }],
    [{ game: "chess", difficulty: "hard" }],
    [{ difficulty: undefined }],
    [null],
    [[]],
  ])("rejects all of malformed structured content %j", (structuredContent) => {
    notify({ structuredContent });
    expect(logError).toHaveBeenCalledExactlyOnceWith("ChatCade: invalid MCP tool structuredContent", structuredContent);
    expect(onToolOpen).not.toHaveBeenCalled();
  });

  it("logs tool errors without parsing the payload or opening a game", () => {
    const result = { isError: true, structuredContent: { difficulty: "hard" } };
    notify(result);
    expect(logError).toHaveBeenCalledExactlyOnceWith("ChatCade: MCP tool returned an error", result);
    expect(onToolOpen).not.toHaveBeenCalled();
  });
});
