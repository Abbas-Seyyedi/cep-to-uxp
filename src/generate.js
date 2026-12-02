const fs = require("fs");
const path = require("path");
const { solidPng } = require("./png");
const { renderCompat, renderBootstrap, renderWebviewHost, renderWebviewHtml, renderWebviewGuard, renderRuntime } = require("./render-shim");
const { renderReport, renderCalls, renderHybrid } = require("./render-report");

const SKIP_DIRS = new Set(["node_modules", ".git", "csxs"]);

function copyFilter(source) {
  const parts = source.split(path.sep);
  return !parts.some((part) => SKIP_DIRS.has(part.toLowerCase()) || part === ".debug");
}

function safeId(value, fallback) {
  const cleaned = String(value || "").replace(/[^A-Za-z0-9._-]/g, "_");
  return cleaned || fallback;
}

function panelsFrom(manifest, pluginId) {
  const extensions = manifest.extensions.length
    ? manifest.extensions
    : [{ id: pluginId + ".panel", type: "Panel", menu: manifest.bundleName, mainPath: "index.html" }];

  return extensions.map((extension, index) => {
    const size = extension.size || { width: 320, height: 480 };
    const minSize = extension.minSize || { width: 230, height: 200 };
    const maxSize = extension.maxSize || { width: 2000, height: 2000 };
    return {
      id: safeId(extension.id, "panel" + index),
      type: "panel",
      label: extension.menu || manifest.bundleName || "Panel",
      size,
      minSize,
      maxSize,
      mainPath: (extension.mainPath || "index.html").replace(/\\/g, "/")
    };
  });
}

function buildManifest(manifest, host, panels, permissions) {
  return {
    manifestVersion: 5,
    id: safeId(manifest.bundleId, "com.local.cep2uxp"),
    name: manifest.bundleName || "Migrated CEP Plugin",
    version: manifest.bundleVersion || "1.0.0",
    main: "index.html",
    host: {
      app: host.app,
      minVersion: host.minVersion
    },
    entrypoints: panels.map((panel) => ({
      type: panel.type,
      id: panel.id,
      label: { default: panel.label },
      minimumSize: panel.minSize,
      maximumSize: panel.maxSize,
      preferredDockedSize: panel.size,
      preferredFloatingSize: panel.size
    })),
    icons: [
      {
        width: 48,
        height: 48,
        path: "icons/icon.png",
        scale: [1, 2],
        theme: ["darkest", "dark", "medium", "lightest", "light", "all"],
        species: ["generic"]
      }
    ],
    requiredPermissions: permissions
  };
}

function permissionsFor(signals, ui) {
  const permissions = {};
  if (signals.network) permissions.network = { domains: "all" };
  if (signals.openExternal) {
    permissions.launchProcess = { schemes: ["http", "https"], extensions: [] };
  }
  if (signals.inlineCode) permissions.allowCodeGenerationFromStrings = true;
  if (ui === "webview") {
    permissions.webview = {
      allow: "yes",
      domains: "all",
      allowLocalRendering: "yes",
      enableMessageBridge: "localAndRemote"
    };
  }
  return permissions;
}

function relativeScript(fromHtml, target) {
  const relative = path.relative(path.dirname(fromHtml), target).split(path.sep).join("/");
  return relative || path.basename(target);
}

function injectHtml(html, scripts) {
  if (html.includes("<!-- cep2uxp -->")) return html;
  const tags = "<!-- cep2uxp -->\n" + scripts.map((src) => `<script src="${src}"></script>`).join("\n") + "\n";
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (match) => match + "\n" + tags);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (match) => match + "\n<head>\n" + tags + "</head>");
  return tags + html;
}

function transformCopiedTree(root, panels, ui) {
  const htmlFiles = [];
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
        continue;
      }
      if (entry.name.toLowerCase() === "csinterface.js") {
        fs.writeFileSync(full, "/* Replaced by cep2uxp. Loaded from cep2uxp/cep-compat.js before this file. */\n", "utf8");
      }
      if (entry.name.toLowerCase().endsWith(".html") || entry.name.toLowerCase().endsWith(".htm")) {
        htmlFiles.push(full);
      }
    }
  }
  visit(root);

  const mainTargets = new Set(panels.map((panel) => panel.mainPath.toLowerCase()));
  for (const file of htmlFiles) {
    const rel = path.relative(root, file);
    const compat = relativeScript(rel, path.join("cep2uxp", "cep-compat.js"));
    const scripts = [];
    if (ui === "webview") scripts.push(relativeScript(rel, path.join("cep2uxp", "webview-guard.js")));
    scripts.push(compat);
    if (ui === "native" && mainTargets.has(rel.split(path.sep).join("/").toLowerCase())) {
      scripts.unshift(relativeScript(rel, path.join("cep2uxp", "runtime.js")));
      scripts.push(relativeScript(rel, path.join("cep2uxp", "bootstrap.js")));
    }
    const html = fs.readFileSync(file, "utf8");
    fs.writeFileSync(file, injectHtml(html, scripts), "utf8");
  }
}

function writeShared(dir, host, panels, manifestDocument, strategy, items, model) {
  fs.mkdirSync(path.join(dir, "cep2uxp"), { recursive: true });
  fs.mkdirSync(path.join(dir, "icons"), { recursive: true });
  fs.mkdirSync(path.join(dir, "needs-review"), { recursive: true });
  fs.writeFileSync(path.join(dir, "cep2uxp", "cep-compat.js"), renderCompat(host), "utf8");
  fs.writeFileSync(path.join(dir, "cep2uxp", "runtime.js"), renderRuntime(), "utf8");
  fs.writeFileSync(path.join(dir, "icons", "icon.png"), solidPng(48, 94, 63, 209));
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifestDocument, null, 2) + "\n", "utf8");
  fs.writeFileSync(path.join(dir, "needs-review", "calls.md"), renderCalls(items), "utf8");
  if (strategy.hybrid) fs.writeFileSync(path.join(dir, "needs-review", "HYBRID.md"), renderHybrid(), "utf8");
  fs.writeFileSync(path.join(dir, "migration-report.html"), renderReport(model), "utf8");
  fs.writeFileSync(path.join(dir, "migration-report.json"), JSON.stringify({
    tool: "cep2uxp",
    version: model.version,
    input: model.input,
    output: dir,
    host: host.app,
    strategy,
    counts: model.counts,
    items
  }, null, 2) + "\n", "utf8");
  fs.writeFileSync(path.join(dir, ".cep2uxp.json"), JSON.stringify({
    tool: "cep2uxp",
    version: model.version,
    host: host.app,
    strategy: strategy.ui,
    hybrid: strategy.hybrid
  }, null, 2) + "\n", "utf8");
}

function writeProject(options) {
  const dir = options.dir;
  const uiRoot = options.strategy.ui === "webview" ? path.join(dir, "ui") : dir;
  fs.mkdirSync(uiRoot, { recursive: true });
  fs.cpSync(options.inputDir, uiRoot, { recursive: true, filter: copyFilter });

  const panels = panelsFrom(options.manifest, options.manifest.bundleId);
  const permissions = permissionsFor(options.signals, options.strategy.ui);
  const manifestDocument = buildManifest(options.manifest, options.host, panels, permissions);
  if (options.strategy.ui === "native") {
    manifestDocument.main = panels[0] ? panels[0].mainPath : "index.html";
  }

  transformCopiedTree(uiRoot, panels, options.strategy.ui);

  if (options.strategy.ui === "webview") {
    const shellMain = panels.map((panel) => panel.mainPath)[0] || "index.html";
    const uiIndex = path.join(uiRoot, ...shellMain.split("/"));
    if (!fs.existsSync(uiIndex)) {
      fs.mkdirSync(path.dirname(uiIndex), { recursive: true });
      fs.writeFileSync(uiIndex, "<!DOCTYPE html><html><body><p>MainPath was not found.</p></body></html>\n", "utf8");
    }
    const uiPath = "plugin:/ui/" + shellMain;
    fs.writeFileSync(path.join(dir, "index.html"), renderWebviewHtml(), "utf8");
    fs.writeFileSync(path.join(dir, "index.js"), renderWebviewHost(panels, uiPath), "utf8");
  } else {
    fs.mkdirSync(path.join(dir, "cep2uxp"), { recursive: true });
    fs.writeFileSync(path.join(dir, "cep2uxp", "bootstrap.js"), renderBootstrap(panels), "utf8");
    const mainFile = path.join(dir, ...(manifestDocument.main || "index.html").split("/"));
    if (!fs.existsSync(mainFile)) {
      fs.mkdirSync(path.dirname(mainFile), { recursive: true });
      fs.writeFileSync(mainFile, injectHtml("<!DOCTYPE html><html><head></head><body><p>MainPath was not found in the CEP extension.</p></body></html>\n", [
        "cep2uxp/runtime.js",
        "cep2uxp/cep-compat.js",
        "cep2uxp/bootstrap.js"
      ]), "utf8");
    }
  }

  const model = {
    version: options.version,
    name: manifestDocument.name,
    input: options.inputDir,
    output: dir,
    host: options.host,
    strategy: options.strategy,
    counts: options.counts,
    items: options.items
  };
  writeShared(dir, options.host, panels, manifestDocument, options.strategy, options.items, model);
  if (options.strategy.ui === "webview") {
    const shimDir = path.join(uiRoot, "cep2uxp");
    fs.mkdirSync(shimDir, { recursive: true });
    fs.copyFileSync(path.join(dir, "cep2uxp", "cep-compat.js"), path.join(shimDir, "cep-compat.js"));
    const guard = renderWebviewGuard();
    fs.writeFileSync(path.join(dir, "cep2uxp", "webview-guard.js"), guard, "utf8");
    fs.writeFileSync(path.join(shimDir, "webview-guard.js"), guard, "utf8");
  }
  return { dir, manifest: manifestDocument };
}

module.exports = { writeProject, buildManifest, permissionsFor, SKIP_DIRS };
