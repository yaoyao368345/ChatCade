import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
const read = (file: string) => readFileSync(path.resolve(repoRoot, file), "utf8");
const json = (file: string): unknown => JSON.parse(read(file));
const packagingFiles = [
  ".mcp.json", ".codex-plugin/plugin.json", ".agents/plugins/marketplace.json",
  "plugin.json", "mcp_config.json",
  ".github/workflows/ci.yml", "assets/icon.svg", "assets/icon-dark.svg", "tests/unit/manifest.test.ts",
];

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Expected an object, got ${JSON.stringify(value)}`);
  }
  return value as Record<string, unknown>;
}

function nonBlank(value: unknown): asserts value is string {
  expect(typeof value).toBe("string");
  expect((value as string).trim()).not.toBe("");
}

function insideRepo(target: string) {
  const relative = path.relative(repoRoot, target);
  expect(path.isAbsolute(relative) || relative === ".." || relative.startsWith(`..${path.sep}`)).toBe(false);
}

// Only the block maps, sequences and scalars used by these two YAML files are supported.
function parseConfig(source: string): unknown {
  const lines = source.split(/\r?\n/)
    .map((line) => line.replace(/(?:^| +)#.*$/, "").trimEnd())
    .filter((line) => line.trim() !== "");
  let index = 0;

  function scalar(text: string): unknown {
    if (/^\[[a-z_-]+(?:, [a-z_-]+)*\]$/.test(text)) return text.slice(1, -1).split(", ");
    if (text === "true" || text === "false") return text === "true";
    if (/^[1-9]\d*$/.test(text)) return Number(text);
    if (/^"[a-z0-9-]+"$/i.test(text)) return text.slice(1, -1);
    if (/^[a-z][a-z0-9 /@._'!=\-]*(?::[a-z0-9]+)?$/i.test(text) || text === "${{ matrix.os }}") return text;
    throw new Error(`Unsupported YAML value: ${text}`);
  }

  function block(indent: number): unknown {
    const prefix = " ".repeat(indent);
    const list = lines[index]?.startsWith(`${prefix}- `);
    const items: unknown[] = [];
    const fields: Record<string, unknown> = Object.create(null);

    function field(line: string, level: number, target: Record<string, unknown>) {
      const pair = /^([a-z][a-z0-9-]*):(?: (.+))?$/i.exec(line);
      if (!pair || Object.hasOwn(target, pair[1])) throw new Error(`Invalid YAML mapping: ${line}`);
      target[pair[1]] = pair[2] === undefined ? block(level + 2) : scalar(pair[2]);
    }

    while (index < lines.length && lines[index].startsWith(prefix)) {
      const line = lines[index++].slice(indent);
      if (!list) {
        field(line, indent, fields);
        continue;
      }
      if (!line.startsWith("- ")) throw new Error(`Invalid YAML sequence: ${line}`);
      const item: Record<string, unknown> = Object.create(null);
      field(line.slice(2), indent + 2, item);
      while (lines[index]?.startsWith(`${prefix}  `)) {
        field(lines[index++].slice(indent + 2), indent + 2, item);
      }
      items.push(item);
    }
    if (list) return items;
    if (Object.keys(fields).length === 0) throw new Error(`Missing YAML mapping at line ${index + 1}`);
    return fields;
  }

  const result = block(0);
  expect(index).toBe(lines.length);
  return result;
}

function svgAttributes(source: string) {
  const attributes: Record<string, string> = Object.create(null);
  for (const [, name, value] of source.matchAll(/\s+([a-zA-Z-]+)="([^"<&]*)"/g)) {
    expect(Object.hasOwn(attributes, name), `Duplicate SVG attribute: ${name}`).toBe(false);
    attributes[name] = value;
  }
  expect(source.replace(/\s+[a-zA-Z-]+="[^"<&]*"/g, "").trim()).toBe("");
  return attributes;
}

function checkIcon(source: string) {
  const svg = /^<svg(\s+[^<>]+)>([\s\S]+)<\/svg>$/.exec(source.trim());
  if (!svg) throw new Error("Expected a single SVG document");
  expect({ ...svgAttributes(svg[1]) }).toStrictEqual({
    xmlns: "http://www.w3.org/2000/svg", viewBox: "0 0 64 64", width: "64", height: "64",
  });
  const shape = /<(rect|path|circle)(\s+[^<>]+?)\/>/g;
  expect(svg[2].replace(shape, "").trim()).toBe("");
  const elements = [...svg[2].matchAll(shape)];
  expect(elements.length).toBeGreaterThan(0);
  for (const [, tag, rawAttributes] of elements) {
    const geometry = tag === "rect" ? ["x", "y", "width", "height"] : tag === "circle" ? ["cx", "cy", "r"] : ["d"];
    const attributes = svgAttributes(rawAttributes);
    for (const name of geometry) expect(attributes).toHaveProperty(name);
    for (const [name, value] of Object.entries(attributes)) {
      if (name === "d" && tag === "path") {
        expect(value).toMatch(/^M\d+ \d+(?: (?:[ML]\d+ \d+|[HV]\d+))+$/);
      } else if (name === "fill" || name === "stroke") {
        expect(value).toMatch(/^(?:#[0-9a-f]{6}|none)$/i);
      } else if (name === "stroke-linecap" || name === "stroke-linejoin") {
        expect(value).toBe("round");
      } else {
        expect([...geometry, ...(tag === "rect" ? ["rx"] : []), "stroke-width"]).toContain(name);
        expect(value).toMatch(/^\d+$/);
        if (["width", "height", "r"].includes(name)) expect(Number(value)).toBeGreaterThan(0);
      }
    }
  }
  const colors = elements.flatMap(([, , attributes]) => {
    const { fill, stroke } = svgAttributes(attributes);
    return [fill, stroke].filter((color) => color?.startsWith("#")).map((color) => color.toLowerCase());
  });
  expect(colors.length).toBeGreaterThan(0);
  return [...new Set(colors)].sort();
}

const nativeBuildMarker = /\b(?:node-gyp|binding\.gyp|prebuild-install|nan)\b/i;
const existingOptionalBinary = /^(?:@rollup\/rollup-[\w-]+|fsevents)$/;

function checkInstalledBuilds() {
  const store = path.join(repoRoot, "node_modules", ".pnpm");
  const checked = new Set<string>();
  const realDirectories = (directory: string) => readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => path.join(directory, entry.name));

  for (const entry of realDirectories(store)) {
    const entryName = path.basename(entry);
    if (entryName === "node_modules") continue;
    const nested = path.join(entry, "node_modules");
    expect(existsSync(nested), `${entryName}: missing node_modules`).toBe(true);
    const directories = realDirectories(nested).flatMap((directory) =>
      path.basename(directory).startsWith("@") ? realDirectories(directory) : [directory]);
    expect(directories.length, entryName).toBeGreaterThan(0);

    for (const directory of directories) {
      const pkg = object(json(path.join(directory, "package.json")));
      const name = pkg.name;
      nonBlank(name);
      const label = path.relative(store, directory);
      expect(existsSync(path.join(directory, "binding.gyp")), label).toBe(false);
      expect(pkg.gypfile, label).not.toBe(true);
      const scripts = object(pkg.scripts ?? {});
      for (const stage of ["preinstall", "install", "postinstall"]) {
        if (name === "esbuild" && stage === "postinstall") expect(scripts[stage], label).toBe("node install.js");
        else expect(scripts[stage], `${label}: ${stage}`).toBeUndefined();
      }
      if (name !== "esbuild" && !existingOptionalBinary.test(name)) {
        const files = readdirSync(directory, { recursive: true, encoding: "utf8" });
        expect(files.filter((file) => /\.node$/i.test(file)), label).toEqual([]);
      }
      checked.add(name);
    }
  }
  expect([...checked]).toEqual(expect.arrayContaining([
    "@modelcontextprotocol/ext-apps", "@modelcontextprotocol/sdk", "@modelcontextprotocol/server",
    "@openai/mcp-extensions", "esbuild", "vite",
  ]));
}

describe("AC-09 plugin packaging", () => {
  it("starts the packaged stdio server directly with Node", () => {
    expect(json(".mcp.json")).toStrictEqual({
      mcpServers: { chatcade: { command: "node", args: ["./dist/server.js"], cwd: "." } },
    });
  });

  it("declares local execution and all ChatCade interface fields", () => {
    const plugin = object(json(".codex-plugin/plugin.json"));
    const pkg = object(json("package.json"));
    const { description, interface: uiValue, ...manifest } = plugin;
    const { shortDescription, ...ui } = object(uiValue);
    nonBlank(description);
    nonBlank(shortDescription);
    expect(pkg.version).toBe("0.1.0");
    expect(manifest).toStrictEqual({
      name: "chatcade", version: pkg.version, mcpServers: "./.mcp.json",
      extensions: { "com.openai": { requires_local_executor: true } },
    });
    expect(ui).toStrictEqual({
      displayName: "ChatCade", composerIcon: "./assets/icon.svg", logo: "./assets/icon.svg",
      logoDark: "./assets/icon-dark.svg", capabilities: ["Interactive"], category: "Games",
    });
  });

  it("lists ChatCade as available from a local marketplace path inside the repo", () => {
    const marketplace = object(json(".agents/plugins/marketplace.json"));
    nonBlank(marketplace.name);
    if (!Array.isArray(marketplace.plugins)) throw new Error("Expected marketplace plugins array");
    const matches = marketplace.plugins.map(object).filter((entry) => entry.name === "chatcade");
    expect(matches).toHaveLength(1);
    const source = object(matches[0].source);
    expect(source.source).toBe("local");
    nonBlank(source.path);
    expect(path.win32.parse(source.path).root).toBe("");
    const target = path.resolve(repoRoot, source.path);
    insideRepo(target);
    expect(realpathSync(target)).toBe(repoRoot);
    const plugin = realpathSync(path.join(target, ".codex-plugin", "plugin.json"));
    insideRepo(plugin);
    expect(plugin).toBe(realpathSync(path.join(repoRoot, ".codex-plugin", "plugin.json")));
    expect(object(matches[0].policy).installation).toBe("AVAILABLE");
  });

  it("provides two self-contained 64 × 64 SVG icons with different palettes", () => {
    const light = checkIcon(read("assets/icon.svg"));
    const dark = checkIcon(read("assets/icon-dark.svg"));
    expect(light).not.toEqual(dark);
  });

  it("declares valid Antigravity root plugin and MCP manifests", () => {
    expect(json("mcp_config.json")).toStrictEqual({
      mcpServers: { chatcade: { command: "node", args: ["${PLUGIN_ROOT}/dist/server.js"] } },
    });
    const allowedKeys = new Set([
      "name", "displayName", "version", "description", "logo",
      "repository", "suggestedPrompts", "author", "homepage", "disabled",
    ]);
    const plugin = object(json("plugin.json"));
    const pkg = object(json("package.json"));
    for (const key of Object.keys(plugin)) expect(allowedKeys.has(key), `Unexpected key: ${key}`).toBe(true);
    expect(plugin.name).toBe("chatcade");
    expect(plugin.displayName).toBe("ChatCade");
    expect(plugin.version).toBe(pkg.version);
    nonBlank(plugin.description);
    expect(plugin.logo).toBe("assets/icon.svg");
    const logoPath = realpathSync(path.join(repoRoot, plugin.logo as string));
    insideRepo(logoPath);
    expect(existsSync(logoPath)).toBe(true);
    expect(Array.isArray(plugin.suggestedPrompts)).toBe(true);
    const prompts = plugin.suggestedPrompts as unknown[];
    expect(prompts.length).toBeGreaterThanOrEqual(1);
    expect(prompts.length).toBeLessThanOrEqual(3);
    for (const prompt of prompts) nonBlank(prompt);
  });
});

describe("AC-10 cross-platform packaging", () => {
  it.each(packagingFiles)("stores %s as UTF-8 without BOM and with LF", (file) => {
    const bytes = readFileSync(path.join(repoRoot, file));
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    expect(text, file).not.toMatch(/^\uFEFF|\r/);
    expect(text.endsWith("\n"), file).toBe(true);
    expect(text.split("\n").length - 1, file).toBeLessThanOrEqual(1000);
  });

  it("requires effective Git LF attributes for packaging and server files", () => {
    const attributes = read(".gitattributes").split(/\r?\n/).map((line) => line.trim());
    expect(attributes).toContain("* text=auto eol=lf");
    const files = [...packagingFiles, "src/server/index.ts", "scripts/build.mjs"];
    const effective = execFileSync("git", ["check-attr", "text", "eol", "--", ...files], {
      cwd: repoRoot, encoding: "utf8",
    }).trimEnd().split(/\r?\n/);
    for (const file of files) {
      expect(effective.some((line) => line === `${file}: text: auto` || line === `${file}: text: set`), `${file}: text`).toBe(true);
      expect(effective, `${file}: eol`).toContain(`${file}: eol: lf`);
    }
  });

  it("has no shell or batch wrappers anywhere in the repository", () => {
    const excluded = new Set([".git", "node_modules", "dist", "test-results", "playwright-report", ".vitest"]);
    const wrappers: string[] = [];
    function scan(directory: string) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const target = path.join(directory, entry.name);
        if (entry.isDirectory() && !entry.isSymbolicLink()) {
          if (!excluded.has(entry.name)) scan(target);
        } else if (/\.(sh|bat|cmd)$/i.test(entry.name)) {
          wrappers.push(path.relative(repoRoot, target));
        }
      }
    }
    scan(repoRoot);
    expect(wrappers).toEqual([]);
  });

  it("runs the ordered checks on Ubuntu, macOS and Windows with the right Chromium install", () => {
    expect(parseConfig(read(".github/workflows/ci.yml"))).toEqual({
      name: "CI",
      on: ["push", "pull_request"],
      jobs: {
        check: {
          strategy: {
            "fail-fast": false,
            matrix: { os: ["ubuntu-latest", "macos-latest", "windows-latest"] },
          },
          "runs-on": "${{ matrix.os }}",
          steps: [
            { uses: "actions/checkout@v4" },
            { uses: "pnpm/action-setup@v4", with: { version: 11 } },
            { uses: "actions/setup-node@v4", with: { "node-version": "22", cache: "pnpm" } },
            { run: "pnpm install --frozen-lockfile" },
            { run: "pnpm typecheck" },
            { run: "pnpm build" },
            { run: "pnpm test" },
            { if: "runner.os == 'Linux'", run: "pnpm exec playwright install --with-deps chromium" },
            { if: "runner.os != 'Linux'", run: "pnpm exec playwright install chromium" },
            { run: "pnpm test:e2e" },
          ],
        },
      },
    });
  });

  it("allows only esbuild to run dependency builds and forbids native compilation", () => {
    for (const file of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"]) {
      const active = read(file).split(/\r?\n/).filter((line) => !/^\s*#/.test(line)).join("\n");
      expect(active, file).not.toMatch(nativeBuildMarker);
    }
    const pkg = object(json("package.json"));
    expect(pkg.pnpm).toBeUndefined();
    for (const section of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
      for (const name of Object.keys(object(pkg[section] ?? {}))) {
        expect(existingOptionalBinary.test(name)).toBe(false);
        expect(name.startsWith("@esbuild/")).toBe(false);
      }
    }
    expect(parseConfig(read("pnpm-workspace.yaml"))).toEqual({ allowBuilds: { esbuild: true } });

    const lock = /^packages:\r?\n([\s\S]+?)^snapshots:\r?$/m.exec(read("pnpm-lock.yaml"));
    if (!lock) throw new Error("Expected pnpm lockfile package and snapshot sections");
    const entries = [...lock[1].matchAll(/^ {2}'?((?:@[^\s/'@]+\/)?[^\s'@]+)@[^\s']+'?:[^\r\n]*(?:\r?\n {4}[^\r\n]*)*/gm)];
    expect(entries.some(([, name]) => name === "esbuild")).toBe(true);
    for (const [entry, name] of entries) {
      if (/^ {4}(?:os|cpu|libc):/m.test(entry)) {
        expect(/^@esbuild\/[\w-]+$/.test(name) || existingOptionalBinary.test(name), name).toBe(true);
      }
      if (/^ {4}requiresBuild:\s*true/m.test(entry)) expect(name).toBe("esbuild");
    }
    checkInstalledBuilds();
  });
});
