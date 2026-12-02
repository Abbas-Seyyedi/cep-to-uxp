const fs = require("fs");
const path = require("path");
const { guideFor, FILE_GUIDE } = require("./eligible");

function locate(projectDir, relativeFile) {
  const native = path.join(projectDir, relativeFile);
  if (fs.existsSync(native)) return { absolute: native, relative: relativeFile.split(path.sep).join("/") };
  const nested = path.join(projectDir, "ui", relativeFile);
  if (fs.existsSync(nested)) {
    return { absolute: nested, relative: "ui/" + relativeFile.split(path.sep).join("/") };
  }
  return null;
}

function excerpt(absolute, line) {
  const lines = fs.readFileSync(absolute, "utf8").split(/\r?\n/);
  const center = line > 0 ? line : 1;
  const start = Math.max(1, center - 40);
  const end = Math.min(lines.length, center + 40);
  const text = lines.slice(start - 1, end).map((value, index) => {
    return String(start + index).padStart(4, " ") + " | " + value;
  }).join("\n");
  return { startLine: start, endLine: end, text: text.slice(0, 8000) };
}

function relatedJsx(projectDir, item) {
  const match = String(item.detail || "").match(/["'`]([A-Za-z_$][\w$]*)\s*\(/);
  if (!match) return "";
  const name = match[1];
  const roots = [projectDir, path.join(projectDir, "ui")];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const files = walkJsx(root, root, []);
    for (const file of files) {
      const source = fs.readFileSync(file, "utf8");
      if (source.includes("function " + name)) return source.slice(0, 4000);
    }
  }
  return "";
}

function walkJsx(dir, root, files) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJsx(full, root, files);
    else if (entry.name.toLowerCase().endsWith(".jsx")) files.push(full);
  }
  return files;
}

function buildTask(projectDir, host, item) {
  const found = locate(projectDir, item.file);
  if (!found) {
    throw new Error("Could not find " + item.file + " in the UXP project.");
  }
  const task = {
    host: { app: host.app, label: host.label, dom: host.dom || null },
    finding: {
      kind: item.kind,
      file: found.relative,
      line: item.line,
      snippet: item.detail || "",
      ruleSuggestion: String(item.suggestion || "").slice(0, 4000)
    },
    excerpt: excerpt(found.absolute, item.line),
    relatedExtendScript: relatedJsx(projectDir, item),
    editableFiles: [found.relative],
    hostGuide: guideFor(host),
    constraints: [
      "Rewrite only this finding.",
      "search must be copied exactly from the file, not from the numbered excerpt prefix.",
      "Do not use evalScript, CSInterface, window.cep, ExtendScript, or Node.",
      "If the host API is uncertain, return status blocked and an empty edits array."
    ]
  };
  if (item.kind === "fs") task.fileGuide = FILE_GUIDE;
  return task;
}

module.exports = { buildTask, locate };
