const fs = require("fs");
const path = require("path");
const { parseManifest } = require("./parse-manifest");

const SKIP_DIRS = new Set(["node_modules", ".git", "csxs"]);
const TEXT_EXTENSIONS = new Set([".js", ".jsx", ".html", ".htm", ".css", ".json", ".ts", ".tsx", ".vue", ".svg", ".xml"]);
const NODE_BUILTINS = ["fs", "path", "os", "child_process", "http", "https", "net", "tls", "crypto", "stream", "buffer", "util", "events", "url", "zlib", "readline", "cluster", "worker_threads", "vm", "module"];

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function walk(dir, root, files) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name.toLowerCase()) || entry.name === ".debug") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, root, files);
      continue;
    }
    if (entry.isFile()) files.push(full);
  }
  return files;
}

function lineAt(content, index) {
  return content.slice(0, index).split(/\r?\n/).length;
}

function lineText(content, line) {
  return content.split(/\r?\n/)[line - 1] || "";
}

function unquote(token) {
  const text = token.trim();
  if (text.length < 2) return null;
  const quote = text[0];
  if ((quote !== "\"" && quote !== "'" && quote !== "`") || text[text.length - 1] !== quote) return null;
  const body = text.slice(1, -1);
  if (quote === "`" && body.includes("${")) return null;
  if (quote === "\"") {
    try {
      return JSON.parse(text);
    } catch (error) {
      return body;
    }
  }
  if (quote === "'") return body.replace(/\\'/g, "'").replace(/\\\\/g, "\\");
  return body;
}

function push(findings, finding) {
  findings.push(finding);
}

function scanContent(rel, content, findings) {
  const evalPattern = /\.evalScript\s*\(\s*(`(?:\\`|[^`])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^)\n]*)/g;
  for (const match of content.matchAll(evalPattern)) {
    const literal = unquote(match[1]);
    const line = lineAt(content, match.index);
    push(findings, {
      kind: "evalScript",
      file: rel,
      line,
      snippet: lineText(content, line).trim(),
      literal,
      dynamic: literal == null
    });
  }

  const fsPattern = /cep\.fs\.(\w+)\s*\(\s*(`[^`]*`|"[^"]*"|'[^']*'|[^)\n]*)/g;
  for (const match of content.matchAll(fsPattern)) {
    const literal = unquote(match[2]);
    const line = lineAt(content, match.index);
    const absolute = typeof literal === "string" && /^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(literal);
    push(findings, {
      kind: "fs",
      file: rel,
      line,
      method: match[1],
      snippet: lineText(content, line).trim(),
      literal,
      absolute
    });
  }

  const simple = [
    ["openExternal", /openURLInDefaultBrowser\s*\(/g],
    ["resize", /resizeContent\s*\(/g],
    ["keyboard", /registerKeyEventsInterest\s*\(/g],
    ["flyout", /setPanelFlyoutMenu\s*\(/g],
    ["vulcan", /VulcanInterface/g],
    ["cepProcess", /cep\.process\.\w+\s*\(/g]
  ];
  for (const [kind, pattern] of simple) {
    for (const match of content.matchAll(pattern)) {
      const line = lineAt(content, match.index);
      push(findings, {
        kind,
        file: rel,
        line,
        snippet: lineText(content, line).trim()
      });
    }
  }

  const builtin = new RegExp("require\\s*\\(\\s*['\"](" + NODE_BUILTINS.join("|") + ")['\"]\\s*\\)", "g");
  for (const match of content.matchAll(builtin)) {
    const line = lineAt(content, match.index);
    push(findings, {
      kind: "node",
      file: rel,
      line,
      module: match[1],
      snippet: lineText(content, line).trim()
    });
  }
}

function extractFunctions(source) {
  const functions = [];
  const pattern = /function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g;
  for (const match of source.matchAll(pattern)) {
    let index = match.index + match[0].length;
    let depth = 1;
    while (index < source.length && depth > 0) {
      if (source[index] === "{") depth += 1;
      else if (source[index] === "}") depth -= 1;
      index += 1;
    }
    const body = source.slice(match.index, index);
    functions.push({ name: match[1], source: body });
  }
  return functions;
}

function isFrameworkPath(rel) {
  return /(^|\/)(jquery|react|react-dom|vue|angular|bootstrap)([-.]|$)/i.test(rel);
}

function analyze(inputDir) {
  const manifestPath = path.join(inputDir, "CSXS", "manifest.xml");
  if (!fs.existsSync(manifestPath)) {
    throw new Error("This is not a CEP extension. CSXS/manifest.xml was not found:\n" + inputDir);
  }

  const manifest = parseManifest(fs.readFileSync(manifestPath, "utf8"));
  const files = walk(inputDir, inputDir, []);
  const findings = [];
  const functions = [];
  let inlineCode = false;
  let network = false;
  let iframe = false;
  let browserFramework = false;

  for (const file of files) {
    const rel = toPosix(path.relative(inputDir, file));
    const extension = path.extname(file).toLowerCase();
    if (isFrameworkPath(rel)) browserFramework = true;
    if (!TEXT_EXTENSIONS.has(extension)) continue;

    const content = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    scanContent(rel, content, findings);
    if (extension === ".jsx" || extension === ".js") {
      if (/\.jsx$/i.test(rel) || /jsx\//i.test(rel)) {
        functions.push(...extractFunctions(content).map((fn) => ({ ...fn, file: rel })));
      }
    }
    if (extension === ".html" || extension === ".htm") {
      if (/<iframe\b|<object\b|<embed\b|<frameset\b/i.test(content)) iframe = true;
      if (/\son[a-z]+\s*=/i.test(content)) inlineCode = true;
      if (/<script[^>]+src=["'][^"']*(jquery|react|vue|angular|bootstrap)/i.test(content)) browserFramework = true;
    }
    if (/\beval\s*\(|new\s+Function\s*\(/.test(content)) inlineCode = true;
    if (/XMLHttpRequest|\bfetch\s*\(|https?:\/\//.test(content)) network = true;
  }

  const signals = {
    iframe,
    browserFramework,
    nodeBuiltin: findings.some((finding) => finding.kind === "node"),
    cepProcess: findings.some((finding) => finding.kind === "cepProcess"),
    network: network || findings.some((finding) => finding.kind === "openExternal"),
    openExternal: findings.some((finding) => finding.kind === "openExternal"),
    inlineCode,
    fs: findings.some((finding) => finding.kind === "fs"),
    jsx: functions.length > 0 || files.some((file) => file.toLowerCase().endsWith(".jsx")),
    nodeFlag: manifest.nodejs
  };

  return { inputDir, manifest, findings, functions, signals };
}

module.exports = { analyze };
