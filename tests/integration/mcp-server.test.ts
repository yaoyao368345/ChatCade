import { spawn } from "node:child_process";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseJSONRPCMessage, type ListToolsResult } from "@modelcontextprotocol/server";
import { expect, test } from "vitest";

const buildScript = "../../scripts/build.mjs";
const { assertSelfContained }: { assertSelfContained(html: string): void } = await import(buildScript);

const toolName = "chatcade_open";
const resourceUri = "ui://chatcade/app";
const mimeType = "text/html;profile=mcp-app";
const resourceMeta = { "openai/ui": { preferredDisplayMode: "inline", availableDisplayModes: ["inline", "fullscreen"] } };

async function withTimeout<T>(promise: Promise<T>, ms: number, message: () => string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message())), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

function startServer() {
  const child = spawn(process.execPath, [resolve("dist/server.js")], { stdio: ["pipe", "pipe", "pipe"] });
  const stdout: string[] = [];
  let stderr = "";
  let processError: Error | undefined;
  child.on("error", (error) => { processError = error; });
  child.stdin.on("error", (error) => { processError = error; });
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => stdout.push(chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((done) => {
    child.once("close", (code, signal) => done({ code, signal }));
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const responses = lines[Symbol.asyncIterator]();
  let nextId = 0;

  async function send(method: string, params?: object, id?: number) {
    await new Promise<void>((done, reject) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`, (error) => {
        if (error) reject(error);
        else done();
      });
    });
  }

  async function request(method: string, params?: object) {
    const id = ++nextId;
    const deadline = Date.now() + 5000;
    const timeoutMessage = () => `Timed out waiting for ${method}: ${stderr}`;
    await withTimeout(send(method, params, id), Math.max(1, deadline - Date.now()), timeoutMessage);
    for (;;) {
      if (Date.now() >= deadline) throw new Error(timeoutMessage());
      const line = await withTimeout(responses.next(), Math.max(1, deadline - Date.now()), timeoutMessage);
      if (line.done) throw new Error(`Server closed stdout while waiting for ${method}: ${stderr}`, { cause: processError });
      const frame = parseJSONRPCMessage(JSON.parse(line.value));
      if (!("id" in frame) || frame.id !== id) continue;
      if ("error" in frame) throw new Error(`${method}: ${JSON.stringify(frame.error)}`);
      if ("result" in frame) return frame.result;
    }
  }

  async function stop() {
    child.stdin.end();
    try {
      const { code, signal } = await withTimeout(closed, 2000, () => "Server did not exit after stdin closed")
        .catch(async (error: unknown) => {
          child.kill();
          try {
            await withTimeout(closed, 1000, () => "Server did not close after kill");
          } catch {
            child.kill("SIGKILL");
            await withTimeout(closed, 2000, () => "Server did not close after SIGKILL");
          }
          throw error;
        });
      if (processError || code !== 0 || signal) {
        throw new Error(`Server exited with code ${code}, signal ${signal}: ${stderr}`, { cause: processError });
      }
    } finally {
      lines.close();
    }
  }

  return { request, notify: send, stop, stdout };
}

function assertStdoutFrames(stdout: string) {
  expect(stdout.endsWith("\n"), "stdout must end with a newline").toBe(true);
  const frames = stdout.replace(/\r?\n$/, "").split(/\r?\n/);
  for (const [index, line] of frames.entries()) {
    expect(line.trim(), `stdout frame ${index + 1} is blank`).not.toBe("");
    expect(line.includes("\r"), `stdout frame ${index + 1} contains a bare CR`).toBe(false);
    expect(parseJSONRPCMessage(JSON.parse(line)).jsonrpc).toBe("2.0");
  }
}

test("AC-03/04: bundled server speaks MCP over stdio with no stray stdout", async () => {
  const html = await readFile(resolve("dist/app.html"), "utf8");
  const expectedIcons = [
    {
      src: `data:image/svg+xml;base64,${Buffer.from(await readFile(resolve("assets/icon.svg"), "utf8"), "utf8").toString("base64")}`,
      mimeType: "image/svg+xml",
      sizes: ["any"],
      theme: "light",
    },
    {
      src: `data:image/svg+xml;base64,${Buffer.from(await readFile(resolve("assets/icon-dark.svg"), "utf8"), "utf8").toString("base64")}`,
      mimeType: "image/svg+xml",
      sizes: ["any"],
      theme: "dark",
    },
  ];
  const server = startServer();
  try {
    expect(await server.request("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "chatcade-integration", version: "1.0.0" },
    })).toMatchObject({
      serverInfo: { name: "chatcade", title: "ChatCade", icons: expectedIcons },
      capabilities: { tools: {}, resources: {} },
    });
    await server.notify("notifications/initialized");

    const { tools } = await server.request("tools/list") as ListToolsResult;
    const tool = tools.find(({ name }) => name === toolName);
    expect(tool?.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(tool).toMatchObject({
      title: "ChatCade",
      icons: expectedIcons,
      inputSchema: {
        type: "object",
        properties: {
          game: { type: "string", enum: ["minesweeper", "sudoku"] },
          difficulty: { type: "string" },
        },
      },
      _meta: {
        ui: { resourceUri },
        "openai/ui": { entrypoints: expect.arrayContaining([{ type: "thread" }, { type: "global" }]) },
        "com.google.antigravity/ui": {
          entrypoints: expect.arrayContaining([
            { type: "aux_pane", title: "ChatCade" },
            { type: "global", title: "ChatCade" },
          ]),
        },
      },
    });
    expect(tool?.inputSchema.required ?? []).toEqual([]);

    for (const args of [undefined, {}, { game: "sudoku", difficulty: "hard" }, { game: "minesweeper" }, { difficulty: "easy" }]) {
      const result = await server.request("tools/call", { name: toolName, arguments: args });
      expect(result).not.toHaveProperty("isError", true);
      expect(result).toHaveProperty("structuredContent");
      expect(result.structuredContent).toStrictEqual(args ?? {});
      expect(result).toMatchObject({ content: [{ type: "text", text: expect.any(String) }] });
    }
    expect(await server.request("tools/call", {
      name: toolName, arguments: { game: "minesweeper", difficulty: "impossible" },
    })).toMatchObject({ isError: true, content: [{ type: "text", text: expect.stringMatching(/invalid difficulty/i) }] });

    expect(await server.request("resources/list")).toMatchObject({
      resources: expect.arrayContaining([expect.objectContaining({ uri: resourceUri, mimeType, _meta: resourceMeta })]),
    });
    expect(await server.request("resources/read", { uri: resourceUri })).toMatchObject({
      contents: [{ uri: resourceUri, mimeType, text: html, _meta: resourceMeta }],
    });
  } finally {
    await server.stop();
  }

  assertStdoutFrames(server.stdout.join(""));
}, 20_000);

test("AC-04: server source has no console.log calls", async () => {
  const root = resolve("src/server");
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  for (const file of entries.filter((entry) => entry.isFile())) {
    const path = join(file.parentPath, file.name);
    expect(await readFile(path, "utf8"), path).not.toMatch(/\bconsole\s*\.\s*log\b/);
  }
});

test("AC-04: stdout requires newline-terminated JSON-RPC frames without blanks or bare CR", () => {
  const frame = '{"jsonrpc":"2.0","id":1,"result":{}}';
  for (const newline of ["\n", "\r\n"]) {
    expect(() => assertStdoutFrames(`${frame}${newline}${frame}${newline}`)).not.toThrow();
  }
  for (const stdout of ["", frame, `${frame}\n${frame}`, "\n", `${frame}\r\r\n`,
    `${frame}\n\n`, `${frame}\n \t\n${frame}\n`, `${frame}\nstray log\n`]) {
    expect(() => assertStdoutFrames(stdout)).toThrow();
  }
});

test("AC-05: served app (byte-for-byte equal to the build) is self-contained", async () => {
  const html = await readFile(resolve("dist/app.html"), "utf8");
  expect(html).toMatch(/<script\b(?![^>]*\bsrc\s*=)[^>]*>\s*[^<\s]/i);
  expect(html).toMatch(/<style\b[^>]*>\s*[^<\s]/i);
  expect(() => assertSelfContained(html)).not.toThrow();
  await expect(readFile(resolve("dist/index.html"))).rejects.toMatchObject({ code: "ENOENT" });
});

test.each([
  '<style>@import"https://example.org/theme.css";</style>',
  "<style>@import'../theme.css';</style>",
  '<style>@import url("//example.org/theme.css");</style>',
  '<style>div{background:url(sibling.png)}</style>',
  '<div style="background:url(/sibling.png)"></div>',
  '<img src="./sibling.png">',
  '<script src="./app.js"></script>',
  '<link rel="stylesheet" href="https://example.org/theme.css">',
  '<video poster="poster.png"></video>',
  '<object data="./object.svg"></object>',
  '<svg><image href="./image.svg"/></svg>',
  '<svg><use xlink:href="sprite.svg#icon"/></svg>',
  '<img srcset="data:image/png;base64,AAAA 1x, ./sibling.png 2x">',
  '<link imagesrcset="data:image/png;base64,AAAA, ../sibling.png">',
  '<style>div{background:image-set("https://example.org/bg.png" 1x)}</style>',
  `<style>div{background:-webkit-image-set("data:image/png;base64,AAAA" 1x, 'https://example.org/bg@2x.png' 2x)}</style>`,
  '<style>@font-face{src:src("https://example.org/bg.png")}</style>',
  '<style>div{background:image-set(url(./bg.png) 1x)}</style>',
  '<style>div{background:image-set(src("./bg.png") 1x)}</style>',
  '<style>div{background:image-set(image-set("./bg.png" 1x) 2x)}</style>',
  '<div style="background:image-set(&quot;https://example.org/bg.png&quot; 1x)"></div>',
  '<div style="background:image-set(&#34;./bg.png&#x22; 1x)"></div>',
  '<img/src="https://example.org/photo.png">',
  '<svg><feImage href="https://example.org/photo.png"/></svg>',
  '<svg><feImage xlink:href="./photo.png"/></svg>',
  '<base href="https://example.org/"/>',
  '<svg><script xlink:href="./x.js"></script></svg>',
  '<svg><script xlink:href="#local"/><feImage href="./photo.png"/></svg><script>0;</script>',
  '<body background="./bg.png"></body>',
  '<object codebase="./plugins/"></object>',
  '<html manifest="./cache.appcache"></html>',
  '<a ping="https://example.org/ping"></a>',
  '<a ping="#local https://example.org/ping"></a>',
  '<svg><rect fill="url(https://example.org/grad.svg#g)"/></svg>',
  '<meta http-equiv="refresh" content="0;url=https://example.org/">',
  '<meta content="0; URL = &apos;./next.html&apos;" http-equiv="REFRESH">',
  `<iframe srcdoc='<img src="https://example.org/a.png">'></iframe>`,
  '<iframe srcdoc="&lt;img src=&quot;./sibling.png&quot;&gt;"></iframe>',
  '<script type="module">import "https://example.invalid/ui.js";</script>',
  '<script type="module">export { x } from "./chunk.js";</script>',
  '<script type="module">await import("https://example.invalid/lazy.js");</script>',
  '<script type=" MoDuLe ">const load = () => import(`./lazy.js`);</script>',
  '<script type="importmap">{"imports":{"foo":"https://example.invalid/foo.js"}}</script>',
  '<script type=" IMPORTMAP ">{"scopes":{"/feature/":{"foo":"./foo.js"}}}</script>',
  '<meta http-equiv="refresh" content="0; https://example.invalid/next">',
  '<meta http-equiv="refresh" content="0, https://example.invalid/next">',
  '<meta http-equiv="refresh" content=" 5.5  &apos;./next.html&apos;">',
  '<script>import("https://example.invalid/lazy.js")</script>',
  '<script type=" Application/JavaScript ; charset=UTF-8 ">import("./lazy.js")</script>',
  '<script type="text/ecmascript">import(`./lazy.js`)</script>',
  '<script type="module">import "unmapped-package";</script>',
  '<script type="importmap">{"imports":{"game":"data:text/javascript,0"}}</script><script type="module">import "game-extra";</script>',
  '<script type="importmap">{"scopes":{"/feature/":{"game":"data:text/javascript,0"}}}</script><script type="module">import "game";</script>',
  '<script type="importmap">{"imports":{"game":"https://example.invalid/game.js"}}</script><script type="module">import "game";</script>',
  '<script type="importmap; charset=utf-8">{"imports":{"game":"data:text/javascript,0"}}</script><script type="module">import "game";</script>',
  '<meta http-equiv="refresh" content=".5; url=https://example.invalid/next">',
  '<meta http-equiv="refresh" content=".5; https://example.invalid/next">',
  '<meta http-equiv="refresh" content=" .5..2 , URL = &quot;./next.html&quot; trailing">',
])("AC-05: rejects external asset in %s", (html) => {
  expect(() => assertSelfContained(html)).toThrow(/External (CSS )?resource/);
});

test("AC-05: allows inline URL schemes, SVG namespaces, and script strings", () => {
  expect(() => assertSelfContained(`
    <style>@import"data:text/css,div%7B%7D";div{mask:url(#icon);background:url(data:image/png;base64,AAAA)}</style>
    <svg xmlns="http://www.w3.org/2000/svg"><use xlink:href="#icon"/></svg>
    <img src="data:image/png;base64,AAAA" srcset="data:image/png;base64,AAAA 1x, data:image/png;base64,BBBB 2x">
    <style>
      /* image-set("https://example.org/a.png" 1x) */
      div{background:image-set("data:image/png;base64,AAAA" 1x type("image/png"));content:'image-set("https://example.org/a.png" 1x)'}
      @font-face{src:src('data:font/woff2;base64,AAAA')}
    </style>
    <svg><feImage href="#img"/><rect fill="url(#grad)" stroke="currentColor"/></svg>
    <a href="https://example.org/">Link</a><area href="https://example.org/">
    <iframe srcdoc="&lt;img src=&quot;data:image/png;base64,AAAA&quot;&gt;"></iframe>
    <p title="&#x110000;">Invalid entity is replaced without throwing</p>
    <meta http-equiv="refresh" content="5">
    <meta http-equiv="refresh" content="0;">
    <meta http-equiv="refresh" content="2.5, URL = &quot;#same-page&quot;">
    <script type="module">const docs = 'https://react.dev/errors/1'; const example = '<img src="./sibling.png">';</script>
    <script type="module">import "data:text/javascript,0"; export { x } from "data:text/javascript,export const x=1";</script>
    <script type="importmap">{"imports":{"foo":"data:text/javascript,0"},"scopes":{"/feature/":{"bar":"data:text/javascript,1"}}}</script>
    <script>const docs = 'https://react.dev/errors/1'; const example = '<img src="./sibling.png">';</script>
  `)).not.toThrow();
});

test("AC-05: skips non-JavaScript script data blocks", () => {
  expect(() => assertSelfContained(`
    <script type="application/json">{"url":"https://example.invalid/data.json"}</script>
    <script type="text/plain">import("https://example.invalid/not-executed.js")</script>
  `)).not.toThrow();
});

test("AC-05: accepts verified inline import-map aliases", () => {
  expect(() => assertSelfContained(`
    <script type="importmap">{"imports":{"game":"data:text/javascript,0","inline/":"data:text/javascript,0/"}}</script>
    <script type="module">import "game"; export * from "inline/helper.js";</script>
    <script type="text/javascript; charset=utf-8">import("game");</script>
  `)).not.toThrow();
});
