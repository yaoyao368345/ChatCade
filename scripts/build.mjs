import { readFile, rename, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build as bundleServer } from "esbuild";
import ts from "typescript";
import { build as bundleApp } from "vite";

const scriptPath = fileURLToPath(import.meta.url);
const root = dirname(dirname(scriptPath));
const dist = join(root, "dist");
const appPath = join(dist, "app.html");
const serverPath = join(dist, "server.js");

const inlineUrl = /^(?:data:|#)/i;
const javascriptMimeTypes = new Set([
  "application/ecmascript", "application/javascript", "application/x-ecmascript", "application/x-javascript",
  "text/ecmascript", "text/javascript", "text/javascript1.0", "text/javascript1.1", "text/javascript1.2",
  "text/javascript1.3", "text/javascript1.4", "text/javascript1.5", "text/jscript", "text/livescript",
  "text/x-ecmascript", "text/x-javascript",
]);
const cssString = String.raw`"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'`;
const cssComment = String.raw`/\*[\s\S]*?\*/`;
const cssTokens = new RegExp([
  cssComment,
  String.raw`@import(?:\s|${cssComment})*(?<importUrl>${cssString})`,
  String.raw`(?<![\w-])(?:url|src)\(\s*(?<resource>${cssString}|(?:\\.|[^)\\])*)\s*\)`,
  String.raw`(?<![\w-])(?<imageSet>(?:-webkit-)?image-set\()`,
  `(?<quoted>${cssString})`,
  String.raw`(?<paren>[()])`,
].join("|"), "gi");
const cssAttributes = new Set([
  "style", "fill", "stroke", "filter", "clip-path", "mask", "marker", "marker-start", "marker-mid", "marker-end", "cursor",
]);
const namedEntities = { quot: '"', apos: "'", amp: "&", lt: "<", gt: ">" };

function decodeHtmlEntities(value) {
  return value.replace(/&(quot|apos|amp|lt|gt|#(\d+)|#x([\da-f]+));/gi, (_, entity, decimal, hex) => {
    if (decimal === undefined && hex === undefined) return namedEntities[entity.toLowerCase()];
    const cp = decimal !== undefined ? Number(decimal) : Number.parseInt(hex, 16);
    return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : "\uFFFD";
  });
}

function unquote(value) {
  const trimmed = value.trim();
  return /^(?:"[\s\S]*"|'[\s\S]*')$/.test(trimmed) ? trimmed.slice(1, -1).trim() : trimmed;
}

function assertInlineCss(css) {
  let depth = 0;
  const imageSetDepths = [];
  for (const { groups: { importUrl, resource, imageSet, quoted, paren } } of css.matchAll(cssTokens)) {
    if (imageSet) imageSetDepths.push(++depth);
    else if (paren === "(") depth++;
    else if (paren === ")") {
      if (imageSetDepths.at(-1) === depth) imageSetDepths.pop();
      depth = Math.max(0, depth - 1);
    }
    const url = importUrl ?? resource ?? (imageSetDepths.at(-1) === depth ? quoted : undefined);
    if (url !== undefined && !inlineUrl.test(unquote(url))) {
      throw new Error(`External CSS resource in app.html: ${url}`);
    }
  }
}

function assertInlineSrcset(value, tag, attr) {
  // An image candidate URL ends at whitespace, not at commas inside a data URL.
  for (const [, candidate] of value.matchAll(/([^,\s]\S*)(?:(?<!,)\s+[^,]*)?/g)) {
    if (!inlineUrl.test(candidate)) {
      throw new Error(`External resource in app.html: <${tag}> ${attr}=${candidate}`);
    }
  }
}

function assertInlineScript(body, type, isInlineSpecifier) {
  const source = ts.createSourceFile("inline.mjs", body, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  function visit(node) {
    let specifier;
    if (type === "module" && (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) {
      specifier = node.moduleSpecifier;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      specifier = node.arguments[0];
    }
    if (specifier && ts.isStringLiteralLike(specifier) && !isInlineSpecifier(specifier.text)) {
      throw new Error(`External resource in app.html: <script${type ? ` type="${type}"` : ""}> ${specifier.text}`);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

function collectInlineAliases(body, aliases) {
  const { imports, scopes } = JSON.parse(body);
  for (const mappings of [imports, ...Object.values(scopes ?? {})]) {
    for (const target of Object.values(mappings ?? {})) {
      if (typeof target !== "string" || !/^data:/i.test(target)) {
        throw new Error(`External resource in app.html: <script type="importmap"> ${JSON.stringify(target)}`);
      }
    }
  }
  for (const alias of Object.keys(imports ?? {})) aliases.add(alias);
}

function metaRefreshTarget(content) {
  const delay = /^[\t\n\f\r ]*[0-9.]+(?=$|[\t\n\f\r ;,])[\t\n\f\r ]*[;,]?[\t\n\f\r ]*/.exec(content);
  if (!delay) return "";
  const target = content.slice(delay[0].length).replace(/^url[\t\n\f\r ]*=[\t\n\f\r ]*/i, "");
  const quote = target[0];
  if (quote !== '"' && quote !== "'") return target.trim();
  const end = target.indexOf(quote, 1);
  return target.slice(1, end === -1 ? undefined : end).trim();
}

/** @param {string} html */
export function assertSelfContained(html) {
  const aliases = new Set();
  const scripts = [];
  const tags = /<!--[\s\S]*?-->|<([a-z][\w:-]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
  for (let match; (match = tags.exec(html));) {
    const [opening, name, attributes] = match;
    if (name === undefined) continue;
    const tag = name.toLowerCase();
    const attrs = Array.from(attributes.matchAll(/[\s/]+([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g),
      ([, key, doubleQuoted, singleQuoted, bare]) => [key.toLowerCase(), decodeHtmlEntities(doubleQuoted ?? singleQuoted ?? bare).trim()]);
    if ((tag === "script" || tag === "style") && !opening.endsWith("/>")) {
      const endTag = tag === "script" ? /<\/script\s*>/gi : /<\/style\s*>/gi;
      endTag.lastIndex = tags.lastIndex;
      const close = endTag.exec(html);
      const body = html.slice(tags.lastIndex, close?.index);
      if (tag === "style") {
        assertInlineCss(body);
      } else {
        const type = attrs.find(([attr]) => attr === "type")?.[1].toLowerCase() ?? "";
        const essence = type.split(";", 1)[0].trim();
        if (type === "importmap") collectInlineAliases(body, aliases);
        if (!type || essence === "module" || javascriptMimeTypes.has(essence)) scripts.push({ body, type: essence });
      }
      tags.lastIndex = close ? endTag.lastIndex : html.length;
    }
    const refresh = tag === "meta" && attrs.find(([attr]) => attr === "http-equiv")?.[1].toLowerCase() === "refresh";
    for (const [attr, value] of attrs) {
      const loadsUrl = attr === "src" || attr === "poster" || attr === "background"
        || (tag === "object" && (attr === "data" || attr === "codebase"))
        || (tag === "html" && attr === "manifest")
        || (["href", "xlink:href"].includes(attr) && tag !== "a" && tag !== "area");
      const refreshUrl = refresh && attr === "content" ? metaRefreshTarget(value) : "";
      const urls = loadsUrl ? [value]
        : attr === "ping" && value ? value.split(/\s+/)
        : refreshUrl ? [refreshUrl] : [];
      for (const url of urls) {
        if (!inlineUrl.test(url)) throw new Error(`External resource in app.html: <${tag}> ${attr}=${url}`);
      }
      if (attr === "srcset" || attr === "imagesrcset") assertInlineSrcset(value, tag, attr);
      if (cssAttributes.has(attr)) assertInlineCss(value);
      if (tag === "iframe" && attr === "srcdoc") assertSelfContained(value);
    }
  }
  const prefixes = [...aliases].filter((alias) => alias.endsWith("/"));
  const isInlineSpecifier = (specifier) => inlineUrl.test(specifier)
    || aliases.has(specifier) || prefixes.some((prefix) => specifier.startsWith(prefix));
  for (const { body, type } of scripts) assertInlineScript(body, type, isInlineSpecifier);
}

if (process.argv[1] && resolve(process.argv[1]) === scriptPath) {
  try {
    await bundleApp({ configFile: join(root, "vite.config.ts") });
    await rename(join(dist, "index.html"), appPath);
    assertSelfContained(await readFile(appPath, "utf8"));

    await bundleServer({
      absWorkingDir: root,
      entryPoints: [join(root, "src", "server", "index.ts")],
      outfile: serverPath,
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node22",
    });

    for (const path of [appPath, serverPath]) {
      console.info(`${path} (${(await stat(path)).size} bytes)`);
    }
  } catch (error) {
    console.error("ChatCade build failed:", error);
    process.exitCode = 1;
  }
}
