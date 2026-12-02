const fs = require("fs");
const path = require("path");

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".github",
  "release",
  "coverage",
  ".cache"
]);

const CODE_EXT = new Set([".js", ".jsx", ".ts", ".tsx", ".html", ".htm", ".xml"]);
const MAX_FILES = 400;
const MAX_BYTES = 800000;

function hasManifest(dir) {
  return fs.existsSync(path.join(dir, "CSXS", "manifest.xml"));
}

function rank(dir) {
  const normal = dir.replace(/\\/g, "/").toLowerCase();
  if (normal.endsWith("/dist/cep")) return 0;
  if (normal.includes("/dist/")) return 1;
  return 10 + normal.split("/").length;
}

function readText(file) {
  try {
    const size = fs.statSync(file).size;
    if (size > MAX_BYTES) return "";
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    return "";
  }
}

function walkDirs(dir, depth, visit) {
  if (depth > 8) return;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    if (SKIP_DIRS.has(entry.name.toLowerCase())) continue;
    const next = path.join(dir, entry.name);
    if (visit(next) === false) continue;
    walkDirs(next, depth + 1, visit);
  }
}

function findManifests(start) {
  const found = [];
  if (hasManifest(start)) found.push(start);
  walkDirs(start, 0, (dir) => {
    if (hasManifest(dir)) {
      found.push(dir);
      return false;
    }
    return true;
  });
  found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return found;
}

function findZxp(start) {
  const found = [];
  const consider = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      return;
    }
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".zxp")) {
        found.push(path.join(dir, entry.name));
      }
    }
  };
  consider(start);
  consider(path.join(start, "dist"));
  consider(path.join(start, "dist", "zxp"));
  return found;
}

function findConfig(start) {
  for (const name of ["cep.config.ts", "cep.config.js", "cep.config.mjs"]) {
    const file = path.join(start, name);
    if (fs.existsSync(file)) return file;
  }
  return "";
}

function readConfig(file) {
  if (!file) return null;
  const text = readText(file).slice(0, 20000);
  const pick = (pattern) => {
    const match = text.match(pattern);
    return match ? match[1] : "";
  };
  const hostBlock = text.match(/hosts\s*:\s*\[([\s\S]*?)\]/);
  const hosts = hostBlock
    ? [...hostBlock[1].matchAll(/name\s*:\s*["']([^"']+)["']/g)].map((match) => match[1])
    : [];
  return {
    file,
    id: pick(/\bid\s*:\s*["']([^"']+)["']/),
    displayName: pick(/displayName\s*:\s*["']([^"']+)["']/),
    hosts,
    node: /enable-nodejs/.test(text)
  };
}

function isBolt(start, configFile) {
  if (configFile) return true;
  const pkg = path.join(start, "package.json");
  if (!fs.existsSync(pkg)) return false;
  return /vite-cep-plugin|bolt-cep/.test(readText(pkg));
}

function scanFiles(dir, hits, state) {
  if (!dir || !fs.existsSync(dir) || state.files >= MAX_FILES) return;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    return;
  }
  for (const entry of entries) {
    if (state.files >= MAX_FILES) return;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.isSymbolicLink() || SKIP_DIRS.has(entry.name.toLowerCase())) continue;
      scanFiles(full, hits, state);
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (!CODE_EXT.has(ext)) continue;
    state.files += 1;
    const text = readText(full);
    if (!text) continue;
    const rel = full;
    if (!hits.qe && /\bqe\s*\.|\benableQE\s*\(/.test(text)) hits.qe = rel;
    if (!hits.evalBridge && /\beval(?:TS|ES)\s*\(/.test(text)) hits.evalBridge = rel;
    if (!hits.react && /\bfrom\s+["']react["']|\brequire\s*\(\s*["']react["']|react-dom/.test(text)) hits.react = rel;
    if (!hits.license && /aescripts-cep-license|aescripts-cep-licensing|initAespLicense/.test(text)) hits.license = rel;
    if (!hits.childProcess && /\bchild_process\b|\bcep\s*\.\s*process\s*\./.test(text)) hits.childProcess = rel;
  }
}

function check(id, level, title, detail, action) {
  return { id, level, title, detail, action: action || "" };
}

function portingNotes(preflight) {
  const notes = [
    "Port behavior so the UXP panel loads in UXP Developer Tool and the same features still run. Do not leave CEP, ExtendScript, or a CEP license call on the startup path.",
    "WebView code cannot require premierepro, photoshop, indesign, uxp, or Node. Call host functions with cep2uxp.call(name, [args]).",
    "Replace evalTS, evalES, and CSInterface.evalScript with cep2uxp.call. Do not read a .jsx file and evaluate it.",
    "Replace Node fs, os, path, Buffer, and cep.fs with cep2uxp.fs, cep2uxp.os, and cep2uxp.path. Store plugin data under cep2uxp.fs.dataFolder().",
    "Premiere has no QE DOM and no app.project. Import a bundled template with project.importFiles or project.importSequences, then place it with SequenceEditor. If a step exists only as qe or app.enableQE, throw new Error(\"cep2uxp: QE DOM is not available in Premiere UXP\").",
    "registerKeyEventsInterest cannot capture global host shortcuts. child_process and cep.process have no equivalent; throw a cep2uxp error there."
  ];
  if (!preflight || !preflight.markers) return notes;
  const markers = preflight.markers;
  if (markers.qe) notes.push("This project calls QE (" + markers.qe + "). Keep the template-import path and do not emit qe.");
  if (markers.react) notes.push("This project uses React (" + markers.react + "). Leave the UI in the WebView and move host work to cep2uxp.call.");
  if (markers.license) notes.push("A CEP license framework is present (" + markers.license + "). The panel must still open if that library is removed.");
  if (markers.evalBridge) notes.push("The UI calls the host through evalTS or evalES (" + markers.evalBridge + "). Preserve each function name and pass the same arguments through cep2uxp.call.");
  if (preflight.config && preflight.config.node) notes.push("The CEP manifest enables Node. UXP has no Node. Use the cep2uxp.fs runtime for those calls.");
  if (markers.childProcess) notes.push("child_process or cep.process is used (" + markers.childProcess + "). Do not spawn a process.");
  return notes;
}

function inspect(root) {
  const start = path.resolve(root);
  const manifests = fs.existsSync(start) && fs.statSync(start).isDirectory() ? findManifests(start) : [];
  const extensionRoot = manifests[0] || "";
  const configFile = fs.existsSync(start) ? findConfig(start) : "";
  const config = readConfig(configFile);
  const bolt = fs.existsSync(start) && isBolt(start, configFile);
  const zxp = fs.existsSync(start) ? findZxp(start) : [];
  const selectedIsBuilt = Boolean(extensionRoot) && path.resolve(extensionRoot) === start;
  let shape = "unknown";
  if (selectedIsBuilt) shape = "built";
  else if (extensionRoot && bolt) shape = "source-built";
  else if (extensionRoot) shape = "nested";
  else if (bolt) shape = "source";
  else if (zxp.length) shape = "zxp";

  const markers = {};
  const state = { files: 0 };
  if (fs.existsSync(start)) {
    const srcDir = path.join(start, "src");
    if (fs.existsSync(srcDir)) scanFiles(srcDir, markers, state);
    else scanFiles(start, markers, state);
    if (extensionRoot && path.resolve(extensionRoot) !== start) scanFiles(extensionRoot, markers, state);
  }

  const name = config && config.displayName ? config.displayName : "This project";
  const id = config && config.id ? " (" + config.id + ")" : "";
  const hosts = config && config.hosts.length ? " Hosts in cep.config: " + config.hosts.join(", ") + "." : "";
  const checks = [];

  if (shape === "built") {
    checks.push(check(
      "shape",
      "ok",
      "Built CEP selected",
      "CSXS/manifest.xml is in the folder you selected. This is the extension Premiere loads. A ZXP is this same folder after it is zipped and signed.",
      ""
    ));
  } else if (shape === "source-built" || shape === "nested") {
    checks.push(check(
      "shape",
      "ok",
      "Source project; converting the built CEP",
      name + id + " is development source. Conversion uses " + extensionRoot + ", which contains CSXS/manifest.xml. cep.config is only the description of that manifest. A ZXP is that built folder packaged for install." + hosts,
      "The TypeScript source is not copied as the panel. The built scripts are."
    ));
  } else if (shape === "source") {
    checks.push(check(
      "shape",
      "block",
      "CEP source has not been built",
      name + id + " has no CSXS/manifest.xml." + hosts + " The installable extension is produced by the project build, usually dist/cep, and a ZXP is that folder packaged. This folder is the source, so it cannot be loaded as UXP yet.",
      "Run the project build so dist/cep exists, or select the installed extension folder, then convert again."
    ));
  } else if (shape === "zxp") {
    checks.push(check(
      "shape",
      "block",
      "A ZXP is the install package, not the folder to convert",
      "Found " + zxp.join(", ") + ". A ZXP is the built CEP zipped and signed. Extract it, or select the folder Premiere installed, and convert that folder.",
      "Select the extracted extension (the folder that contains CSXS/manifest.xml)."
    ));
  } else {
    checks.push(check(
      "shape",
      "block",
      "No CEP extension was found",
      "No CSXS/manifest.xml, cep.config, or ZXP was found inside " + start + ".",
      "Select the built extension folder, the Bolt project that builds it, or the folder where the ZXP was extracted."
    ));
  }

  if (markers.react) {
    checks.push(check(
      "react",
      "fix",
      "React UI will stay in a WebView",
      "Found at " + markers.react + ". A native UXP panel cannot run this UI. The panel shell will be UXP and the existing interface will load in a WebView.",
      "Host calls move to cep2uxp.call. The WebView does not get require()."
    ));
  }
  if (markers.qe) {
    checks.push(check(
      "qe",
      "fix",
      "QE DOM will be removed",
      "Found at " + markers.qe + ". Premiere UXP has no qe and no app.enableQE. Adjustment layers and other QE-only steps must use a bundled template plus the documented Premiere API, or stop with a clear cep2uxp error.",
      "Prefer project.importFiles / importSequences and SequenceEditor."
    ));
  }
  if (markers.evalBridge) {
    checks.push(check(
      "eval",
      "fix",
      "evalTS / evalES will call the host directly",
      "Found at " + markers.evalBridge + ". Those helpers send ExtendScript through CSInterface. Each one becomes cep2uxp.call with the same function name and arguments.",
      ""
    ));
  }
  if (config && config.node) {
    checks.push(check(
      "node",
      "fix",
      "Node will be replaced with the UXP file runtime",
      "cep.config enables Node. UXP cannot require fs, os, path, or child_process. File access goes through cep2uxp.fs.",
      ""
    ));
  }
  if (markers.license) {
    checks.push(check(
      "license",
      "fix",
      "CEP licensing will not be required to open the panel",
      "Found at " + markers.license + ". That framework runs only inside CEP. The UXP panel must load without it.",
      ""
    ));
  }
  if (markers.childProcess) {
    checks.push(check(
      "process",
      "fix",
      "External processes cannot be spawned",
      "Found at " + markers.childProcess + ". UXP has no child_process and no cep.process. Those calls become an explicit cep2uxp error.",
      ""
    ));
  }

  const blocked = checks.find((entry) => entry.level === "block");
  const headline = blocked ? blocked.detail : checks[0].detail;
  return {
    shape,
    headline,
    selected: start,
    extensionRoot,
    otherExtensions: manifests.slice(1),
    config,
    zxp,
    markers,
    checks,
    aiNotes: portingNotes({ markers, config })
  };
}

function formatReport(report) {
  const lines = [report.headline, ""];
  for (const entry of report.checks) {
    const label = entry.level === "ok" ? "Ready" : entry.level === "fix" ? "Will fix" : "Stopped";
    lines.push(label + " — " + entry.title);
    lines.push(entry.detail);
    if (entry.action) lines.push(entry.action);
    lines.push("");
  }
  return lines.join("\n").trim();
}

function reportItems(report) {
  return report.checks.map((entry) => ({
    status: entry.level === "ok" ? "green" : entry.level === "fix" ? "yellow" : "red",
    kind: "preflight",
    title: entry.title,
    detail: entry.detail,
    file: "",
    line: 0,
    suggestion: entry.action
  }));
}

module.exports = { inspect, formatReport, reportItems, portingNotes, hasManifest };
