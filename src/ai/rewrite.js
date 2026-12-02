const fs = require("fs");
const path = require("path");
const { completeRewrite } = require("./client");
const { hostReference, RUNTIME } = require("./reference");
const units = require("./units");
const { refreshReport, safeMessage, emptyAi } = require("./fix");
const { portingNotes } = require("../preflight");
const sourceFns = require("./source-functions");

const SCRIPT_EXT = new Set([".js", ".jsx", ".cjs", ".mjs", ".jsxinc"]);
const HOST_EXT = new Set([".jsx", ".jsxinc"]);
const HOST_DIRS = new Set(["jsx", "host", "extendscript", "jsx-src"]);
const SKIP_DIRS = new Set(["cep2uxp", "node_modules", "needs-review", "icons", ".git", ".debug", "csxs"]);
const VENDOR = /^(csinterface|json2|vulcan|cep_engine_extensions|jquery|lodash|underscore|moment|d3|three)([.-].*)?\.js$/i;
const PPRO_STATICS = new Set(["Project", "FolderItem", "ClipProjectItem", "ProjectItem", "SequenceEditor", "VideoFilterFactory", "AudioFilterFactory", "TickTime", "TrackItemSelection", "Constants", "Markers", "Marker", "EncoderManager", "SourceMonitor", "Sequence", "Transcript", "Keyframe", "PointF", "Color"]);
const DEFAULT_LIMIT = 300;
const CONCURRENCY = 3;

function toPosix(value) {
  return value.split(path.sep).join("/");
}

function listScripts(root) {
  const files = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name.toLowerCase())) visit(full);
        continue;
      }
      const ext = path.extname(entry.name).toLowerCase();
      if (!SCRIPT_EXT.has(ext) || VENDOR.test(entry.name) || /\.map$/i.test(entry.name)) continue;
      files.push(full);
    }
  }
  visit(root);
  return files.sort();
}

function roleOf(rel) {
  const ext = path.extname(rel).toLowerCase();
  if (HOST_EXT.has(ext)) return "host";
  const parts = rel.toLowerCase().split("/");
  return parts.slice(0, -1).some((part) => HOST_DIRS.has(part)) ? "host" : "ui";
}

function hostOutput(rel) {
  return "cep2uxp/host/" + rel.replace(/\.(jsx|jsxinc|cjs|mjs|ts|tsx)$/i, ".js");
}

function namespaceHint(text) {
  const id = text.match(/\bconfig\s*=\s*\{[^}]*\bid\s*:\s*["']([^"']+)["']/);
  const registered = /\bhost\s*\[\s*ns\s*\]\s*=|\$\s*\[\s*ns\s*\]\s*=/.test(text);
  if (id && registered) return id[1];
  return "";
}

function exportedNames(text) {
  const names = new Set();
  const pattern = /(?:^|[\s;{(,])(?:function\s+([A-Za-z_$][\w$]*)\s*\(|(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s+)?function\b)/g;
  let match;
  while ((match = pattern.exec(text))) names.add(match[1] || match[2]);
  return [...names].slice(0, 400);
}

function header(text, start) {
  if (start < 200) return "";
  return text.slice(0, Math.min(start, 3000));
}

function bannedIn(code, role, ui) {
  const rules = [
    [/\bevalScript\s*\(/, "evalScript"],
    [/\bnew\s+CSInterface\b/, "new CSInterface"],
    [/__adobe_cep__/, "__adobe_cep__"],
    [/\bwindow\.cep\.(fs|process)\b/, "window.cep"],
    [/(^|[^\w$.])qe\s*\./, "qe"],
    [/\$\s*\.\s*evalFile\b/, "$.evalFile"],
    [/\bapp\s*\.\s*project\b/, "app.project"],
    [/^\s*#include\b/m, "#include"]
  ];
  if (role === "ui" && ui === "webview") {
    rules.push([/\brequire\s*\(\s*["'](uxp|premierepro|photoshop|indesign|fs|os|path|child_process)["']\s*\)/, "require inside the WebView"]);
  }
  if (role === "ui") {
    rules.push([/\brequire\s*\(\s*["'](child_process|os|crypto)["']\s*\)/, "a Node module"]);
  }
  const hit = rules.find(([pattern]) => pattern.test(code));
  return hit ? hit[1] : "";
}

function unverifiedApis(result, host) {
  const reference = hostReference(host) + "\n" + RUNTIME;
  const unknown = new Set();
  if (host.dom === "premierepro") {
    const pattern = /\bppro\s*\.\s*([A-Za-z_$][\w$]*)/g;
    let match;
    while ((match = pattern.exec(result.code))) {
      if (!PPRO_STATICS.has(match[1])) unknown.add("ppro." + match[1]);
    }
  }
  for (const api of result.usedApis) {
    const method = String(api).split(/[.#\s(]/).filter(Boolean).pop();
    if (method && method.length > 2 && !reference.includes(method)) unknown.add(api);
  }
  return [...unknown].slice(0, 12);
}

function lineOf(text, offset) {
  return units.lineAt(text, offset);
}

function relLines(error, start, text) {
  if (typeof error.pos !== "number") return error.message;
  const line = lineOf(text, error.pos) - lineOf(text, start) + 1;
  return error.message + " (line " + line + " of your code)";
}

async function pool(tasks, limit, worker, signal) {
  let next = 0;
  async function lane() {
    while (next < tasks.length) {
      if (signal && signal.aborted) return;
      const index = next;
      next += 1;
      await worker(tasks[index], index);
    }
  }
  const lanes = [];
  for (let i = 0; i < Math.min(limit, tasks.length); i += 1) lanes.push(lane());
  await Promise.all(lanes);
}

function injectHostScripts(html, tags) {
  if (!tags.length || html.includes("<!-- cep2uxp host -->")) return html;
  const block = "<!-- cep2uxp host -->\n" + tags.map((src) => `<script src="${src}"></script>`).join("\n") + "\n";
  const compat = html.match(/<script src="[^"]*cep2uxp\/cep-compat\.js"><\/script>\n?/);
  if (compat) {
    const at = compat.index + compat[0].length;
    return html.slice(0, at) + block + html.slice(at);
  }
  const runtime = html.match(/<script src="[^"]*cep2uxp\/runtime\.js"><\/script>\n?/);
  if (runtime) {
    const at = runtime.index + runtime[0].length;
    return html.slice(0, at) + block + html.slice(at);
  }
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, block + "</head>");
  return block + html;
}

function wireHostScripts(dir, strategy, hostFiles) {
  if (!hostFiles.length) return;
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const main = strategy.ui === "webview" ? "index.html" : (manifest.main || "index.html");
  const htmlPath = path.join(dir, ...main.split("/"));
  if (!fs.existsSync(htmlPath)) return;
  const tags = hostFiles.map((rel) => {
    const relative = path.relative(path.dirname(htmlPath), path.join(dir, ...rel.split("/")));
    return toPosix(relative);
  });
  const html = fs.readFileSync(htmlPath, "utf8");
  fs.writeFileSync(htmlPath, injectHostScripts(html, tags), "utf8");
}

function updateManifest(dir, needsFiles) {
  const file = path.join(dir, "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  manifest.requiredPermissions = manifest.requiredPermissions || {};
  manifest.requiredPermissions.allowCodeGenerationFromStrings = true;
  if (needsFiles) manifest.requiredPermissions.localFileSystem = "fullAccess";
  fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + "\n", "utf8");
}

function collectFiles(dir, strategy, preflight) {
  const uiRoot = strategy.ui === "webview" ? path.join(dir, "ui") : dir;
  const sources = sourceFns.listHostSources(preflight && preflight.selected);
  const useSource = sources.length > 0;
  const namespace = preflight && preflight.config && preflight.config.id ? preflight.config.id : "";
  const files = [];
  files.skippedBundles = [];
  for (const full of listScripts(uiRoot)) {
    const rel = toPosix(path.relative(uiRoot, full));
    const role = roleOf(rel);
    if (useSource && role === "host") continue;
    const original = fs.readFileSync(full, "utf8");
    if (useSource && sourceFns.isGeneratedBundle(rel, original)) {
      files.skippedBundles.push(rel);
      continue;
    }
    files.push({ rel, role, full, original, uiRoot });
  }
  if (useSource) {
    for (const absolute of sources) {
      const rel = toPosix(path.relative(preflight.selected, absolute));
      const prepared = sourceFns.prepareSourceFile(absolute, rel, namespace);
      if (prepared.functions.length) files.push(prepared);
    }
  }
  return files;
}

function prepareFiles(files) {
  const hostNames = new Set();
  let namespace = "";
  const prepared = [];
  for (const file of files) {
    if (file.fromSource) {
      prepared.push(file);
      if (file.namespace) namespace = namespace || file.namespace;
      for (const name of file.asyncNames) hostNames.add(name);
      continue;
    }
    let text = file.original;
    let asyncNames = [];
    let sourceType = "script";
    const entry = { ...file, chunks: [], error: "", minified: false };
    try {
      if (file.role === "host") {
        text = units.preprocessHost(text);
        const pass = units.asyncPrepass(text);
        text = pass.text;
        asyncNames = pass.asyncNames;
        sourceType = pass.sourceType;
        namespace = namespace || namespaceHint(text);
        for (const name of exportedNames(text)) hostNames.add(name);
      }
      entry.text = text;
      entry.asyncNames = asyncNames;
      entry.sourceType = sourceType;
    } catch (error) {
      entry.text = text;
      entry.asyncNames = [];
      entry.error = "The file could not be parsed as JavaScript: " + error.message;
    }
    prepared.push(entry);
  }

  const allAsync = [...new Set(prepared.flatMap((file) => file.asyncNames))];
  for (const file of prepared) {
    if (file.fromSource || file.error) continue;
    try {
      const planned = units.chunkFile(file.text, { role: file.role, callNames: file.role === "host" ? allAsync : [] });
      file.chunks = planned.chunks;
      file.sourceType = planned.sourceType;
      file.minified = planned.minified;
    } catch (error) {
      file.error = "The file could not be parsed as JavaScript: " + error.message;
    }
  }
  return { files: prepared, asyncNames: allAsync, hostNames: [...hostNames], namespace };
}

function buildTask(project, strategy, file, chunk, shared, preflight) {
  const role = file.role;
  const where = role === "host"
    ? "This code was ExtendScript that ran inside the host app. It now runs as plain modern JavaScript in the UXP plugin context, loaded by a script tag before the UI. require(\"uxp\") and the host module are available."
    : strategy.ui === "webview"
      ? "This code is the original panel UI. It runs inside a UXP WebView like a normal browser page: no require, no uxp, no host module, no Node. Talk to the host only through window.cep2uxp (all methods return promises except os and path)."
      : "This code is the original panel UI. It now runs directly in the UXP plugin context, where require(\"uxp\"), require(\"fs\"), and the host module are available and there is no Node.";
  const callHint = shared.namespace
    ? "Host functions are registered on $[\"" + shared.namespace + "\"]. Call them with await cep2uxp.call([\"$\", \"" + shared.namespace + "\", name], [arg1, arg2]). The result is the real return value, not a JSON string, unless the host function itself returns a string."
    : "Host functions are global. Call them with await cep2uxp.call(name, [arg1, arg2]).";
  return {
    host: { app: project.host.app, label: project.host.label },
    file: file.rel,
    role,
    environment: where,
    section: {
      lines: [chunk.startLine, chunk.endLine],
      insideFunction: Boolean(chunk.context && chunk.context.insideFunction),
      insideAsyncFunction: Boolean(chunk.context && chunk.context.async),
      code: chunk.code
    },
    fileHeader: chunk.functionName ? "" : header(file.text, chunk.start),
    asyncFunctions: role === "host" ? shared.asyncNames.slice(0, 400) : [],
    hostFunctions: role === "ui" ? shared.hostNames.slice(0, 400) : [],
    howToCallHost: role === "ui" ? callHint : "",
    hostReference: role === "host" || strategy.ui !== "webview" ? hostReference(project.host) : "",
    runtimeReference: RUNTIME,
    notes: [
      chunk.functionName
        ? chunk.portKind === "types"
          ? "Return only this function. Remove TypeScript types, the export keyword, as casts, and satisfies. Keep it synchronous unless it uses await. Do not include imports. Do not add host methods that are not already called."
          : "Return only this function, declared as async function " + chunk.functionName + "(). Remove TypeScript types and the export keyword. Do not include imports."
        : "",
      chunk.portKind === "template"
        ? "Remove every use of qe and app.enableQE. Keep the other branches, including any template import, using project.importFiles, project.importSequences, and SequenceEditor."
        : "",
      role === "ui" ? "Replace every evalScript call or evalTS style helper with cep2uxp.call. Keep the helper's name and signature so callers still work; it may now return a promise." : "Keep the functions registered on the same object with the same names.",
      "Replace window.cep.fs, cep_node, and Node fs, os, path calls with cep2uxp.fs, cep2uxp.os, and cep2uxp.path.",
      "Replace code that reads a .jsx file and evaluates it with an immediately resolved success.",
      "child_process, PowerShell, and SendKeys have no UXP equivalent. Throw a clear cep2uxp error there instead."
    ].filter(Boolean).concat(portingNotes(preflight))
  };
}

async function rewriteProject(project, strategy, settings, callbacks = {}) {
  const run = callbacks.completeRewrite || completeRewrite;
  const onProgress = callbacks.onProgress || function () {};
  const signal = callbacks.signal;
  const limit = Math.max(1, Math.min(2000, Number(settings.maxSections) || DEFAULT_LIMIT));
  const stats = emptyAi();
  const items = project.items.map((item) => ({ ...item }));

  const collected = collectFiles(project.dir, strategy, callbacks.preflight);
  const shared = prepareFiles(collected);
  const queue = [];
  for (const file of shared.files) {
    for (const chunk of file.chunks) queue.push({ file, chunk });
  }
  const selected = queue.filter((entry) => !entry.chunk.oversize).slice(0, limit);
  const skipped = queue.length - selected.length;
  stats.sent = selected.length;

  let done = 0;
  await pool(selected, CONCURRENCY, async (entry) => {
    const task = buildTask(project, strategy, entry.file, entry.chunk, shared, callbacks.preflight);
    entry.task = task;
    done += 1;
    onProgress({
      index: done,
      total: selected.length,
      title: "Rewriting lines " + entry.chunk.startLine + "-" + entry.chunk.endLine,
      file: entry.file.rel
    });
    try {
      entry.result = await run({
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        model: settings.model,
        extraInstructions: settings.extraInstructions,
        signal,
        task
      });
    } catch (error) {
      entry.error = safeMessage(error, settings.apiKey);
    }
  }, signal);

  const report = new Map();
  const hostOutputs = [];
  let needsFiles = false;

  for (const file of shared.files) {
    const summary = { rewritten: 0, unchanged: 0, failed: [], unverified: [], blocked: [], ranges: [] };
    report.set(file, summary);
    if (file.error) continue;
    const entries = selected.filter((entry) => entry.file === file).sort((a, b) => b.chunk.start - a.chunk.start);
    let text = file.text;

    for (const entry of entries) {
      const { chunk } = entry;
      const label = "lines " + chunk.startLine + "-" + chunk.endLine;
      if (entry.error) {
        stats.failed += 1;
        if (!stats.errors.includes(entry.error)) stats.errors.push(entry.error);
        summary.failed.push(label + ": " + entry.error);
        continue;
      }
      if (!entry.result) {
        summary.failed.push(label + ": not processed");
        continue;
      }
      let result = entry.result;
      let accepted = null;
      for (let attempt = 0; attempt < 2 && !accepted; attempt += 1) {
        if (result.status !== "rewritten") break;
        const banned = bannedIn(result.code, file.role, strategy.ui);
        let problem = banned ? "The code still uses " + banned + "." : "";
        const standalone = file.fromSource ? result.code.replace(/^\s*export\s+/gm, "") : "";
        const candidate = standalone || (text.slice(0, chunk.start) + result.code + text.slice(chunk.end));
        if (!problem) {
          try {
            units.parseAs(candidate, file.sourceType);
            accepted = { candidate, result };
            if (file.fromSource) entry.acceptedCode = standalone;
            break;
          } catch (error) {
            problem = "The file no longer parses: " + relLines(error, chunk.start, candidate);
          }
        }
        if (attempt === 1 || (signal && signal.aborted)) {
          summary.failed.push(label + ": " + problem);
          stats.failed += 1;
          break;
        }
        try {
          result = await run({
            apiKey: settings.apiKey,
            baseUrl: settings.baseUrl,
            model: settings.model,
            extraInstructions: settings.extraInstructions,
            signal,
            task: entry.task,
            previous: { result: entry.result, error: problem }
          });
        } catch (error) {
          const message = safeMessage(error, settings.apiKey);
          summary.failed.push(label + ": " + problem + " Retry failed: " + message);
          stats.failed += 1;
          break;
        }
      }
      if (!accepted) {
        if (result.status === "unchanged") {
          stats.unchanged += 1;
          summary.unchanged += 1;
        } else if (result.status === "blocked") {
          stats.unchanged += 1;
          summary.blocked.push(label + ": " + (result.summary || "No safe port."));
        }
        continue;
      }
      if (!file.fromSource) text = accepted.candidate;
      stats.patched += 1;
      summary.rewritten += 1;
      summary.ranges.push([chunk.startLine, chunk.endLine]);
      const unknown = unverifiedApis(accepted.result, project.host);
      if (unknown.length || accepted.result.confidence === "low") {
        summary.unverified.push(label + ": " + (unknown.length ? "check " + unknown.join(", ") : "low confidence") + ". " + accepted.result.summary);
      }
      if (/cep2uxp\s*\.\s*fs\b|require\s*\(\s*["']fs["']\s*\)|localFileSystem/.test(accepted.result.code)) needsFiles = true;
    }

    if (file.fromSource) {
      const pieces = [];
      for (const fn of file.functions) {
        if (fn.kind === "qe") {
          pieces.push(sourceFns.stub(fn.name, "QE DOM is not available in Premiere UXP (" + fn.name + ")"));
          summary.blocked.push(fn.name + ": QE-only, so it was not sent. It throws a cep2uxp error.");
          continue;
        }
        if (fn.kind === "oversize") {
          pieces.push(sourceFns.stub(fn.name, fn.name + " is too large to port in one request"));
          summary.blocked.push(fn.name + ": too large to send as one function.");
          continue;
        }
        if (fn.kind === "keep") {
          const js = sourceFns.stripFunction(fn);
          if (js) pieces.push(js);
          else {
            pieces.push(sourceFns.stub(fn.name, fn.name + " could not be converted from TypeScript"));
            summary.blocked.push(fn.name + ": TypeScript types could not be removed, so it throws.");
          }
          continue;
        }
        const entry = entries.find((item) => item.chunk.functionName === fn.name);
        const code = entry && entry.acceptedCode;
        if (code) pieces.push(code);
        else pieces.push(sourceFns.stub(fn.name, fn.name + " was not ported"));
      }
      text = sourceFns.assembleSource(file, pieces);
      try {
        units.parseAs(text, "script");
      } catch (error) {
        summary.failed.push("Assembled file does not parse: " + error.message);
      }
    }
    if (file.role === "host" && !file.error) {
      const outRel = hostOutput(file.rel);
      const outPath = path.join(project.dir, ...outRel.split("/"));
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, file.fromSource ? text : "/* Generated by cep2uxp from " + file.rel + ". ExtendScript was rewritten for UXP. */\n" + text, "utf8");
      hostOutputs.push(outRel);
    } else if (text !== file.original) {
      fs.writeFileSync(file.full, text, "utf8");
    }
  }

  if (signal && signal.aborted && !stats.errors.includes("Cancelled.")) stats.errors.push("Cancelled.");

  wireHostScripts(project.dir, strategy, hostOutputs);
  updateManifest(project.dir, needsFiles || hostOutputs.length > 0);

  const newItems = [];
  if (collected.skippedBundles.length) {
    newItems.push({
      status: "green",
      kind: "source",
      title: "Built bundles were not sent to the AI",
      detail: "These generated files were left as they are:\n" + collected.skippedBundles.join("\n") + "\n\nHost functions were read from the TypeScript source, one function at a time. evalTS in the built UI is dispatched to those functions. QE-only functions were not sent.",
      file: "",
      line: 0,
      suggestion: ""
    });
  }
  for (const [file, summary] of report) {
    const oversize = file.chunks.filter((chunk) => chunk.oversize);
    const pendingSections = selected.filter((entry) => entry.file === file).length;
    const leftOut = queue.filter((entry) => entry.file === file && !entry.chunk.oversize && !selected.includes(entry)).length;
    if (!file.fromSource && !file.error && !pendingSections && !oversize.length && !leftOut) continue;
    const problems = [];
    if (file.error) problems.push(file.error);
    for (const chunk of oversize) problems.push("lines " + chunk.startLine + "-" + chunk.endLine + ": this block is too large to send in one request.");
    problems.push(...summary.failed, ...summary.blocked);
    if (leftOut) problems.push(leftOut + " section(s) were not sent because of the section limit.");
    const status = problems.length ? (summary.rewritten ? "yellow" : "red") : summary.unverified.length ? "yellow" : "ai";
    const target = file.role === "host" ? hostOutput(file.rel) : file.rel;
    const lines = [];
    lines.push(summary.rewritten + " section(s) rewritten, " + summary.unchanged + " needed no change.");
    if (file.role === "host") lines.push("Output: " + target + " (loaded before the UI).");
    if (summary.unverified.length) lines.push("Check these APIs by hand:\n" + summary.unverified.join("\n"));
    if (problems.length) lines.push("Not converted:\n" + problems.join("\n"));
    if (file.minified) lines.push("This file is minified. Results are much better from readable code: rebuild the extension with minification off (Vite: build.minify = false) and convert again.");
    newItems.push({
      status,
      kind: "rewrite",
      title: (status === "ai" ? "AI rewrote " : "AI partly rewrote ") + file.rel,
      detail: lines.join("\n\n"),
      file: file.rel,
      line: 0,
      suggestion: status === "ai" ? "Test every feature that uses this file in the host app." : "Open the file at the listed lines and finish the port by hand, or convert again."
    });
  }

  for (const item of items) {
    if (!item.file) continue;
    const file = shared.files.find((entry) => entry.rel === item.file);
    if (!file) continue;
    const summary = report.get(file);
    const inside = summary && summary.ranges.some(([from, to]) => item.line >= from && item.line <= to);
    if (inside && item.status !== "green") {
      item.status = "ai";
      item.title = "AI rewrote: " + item.title;
    }
  }

  const hostFiles = shared.files.filter((file) => file.role === "host");
  const hostClean = hostFiles.length > 0 && hostFiles.every((file) => {
    const summary = report.get(file);
    return !file.error && summary.failed.length === 0 && summary.blocked.length === 0 && !file.chunks.some((chunk) => chunk.oversize);
  }) && !skipped;
  for (const item of items) {
    if (item.kind === "jsx" && hostOutputs.length) {
      item.status = hostClean ? "ai" : "yellow";
      item.title = hostClean ? "ExtendScript was rewritten to UXP JavaScript" : "ExtendScript was partly rewritten to UXP JavaScript";
      item.detail = "Rewritten files: " + hostOutputs.join(", ") + ". They are loaded by the plugin before the UI. The original JSX stays in place for reference.";
    }
    if (item.kind === "shim") {
      item.detail = "evalScript now runs through the cep2uxp runtime. Rewritten host functions are called with cep2uxp.call. cep.fs still returns an error unless the calling code was rewritten.";
    }
  }

  const merged = items.concat(newItems);
  const tally = refreshReport(project.dir, project.host, strategy, merged);
  return { ...project, items: merged, counts: tally, aiTargets: stats.sent, ai: stats };
}

async function rewriteProjects(result, settings, callbacks) {
  const projects = [];
  const ai = emptyAi();
  for (const project of result.projects) {
    const rewritten = await rewriteProject(project, result.strategy, settings, {
      ...(callbacks || {}),
      preflight: result.preflight
    });
    ai.sent += rewritten.ai.sent;
    ai.patched += rewritten.ai.patched;
    ai.unchanged += rewritten.ai.unchanged;
    ai.failed += rewritten.ai.failed;
    for (const message of rewritten.ai.errors) {
      if (!ai.errors.includes(message)) ai.errors.push(message);
    }
    projects.push(rewritten);
  }
  return { ...result, projects, aiTargets: ai.sent, ai };
}

function planProject(dir, strategy) {
  const shared = prepareFiles(collectFiles(dir, strategy));
  return shared.files.map((file) => ({
    file: file.rel,
    role: file.role,
    sections: file.chunks.length,
    oversize: file.chunks.filter((chunk) => chunk.oversize).length,
    error: file.error
  }));
}

module.exports = { rewriteProject, rewriteProjects, planProject, injectHostScripts, roleOf };
