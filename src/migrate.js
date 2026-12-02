const fs = require("fs");
const path = require("path");
const { analyze } = require("./analyze");
const { findExtension } = require("./find-extension");
const { reportItems } = require("./preflight");
const { decide } = require("./classify");
const { dedupeHosts, resolveHostToken } = require("./hosts");
const { buildItems, counts } = require("./triage");
const { writeProject } = require("./generate");
const { renderReport } = require("./render-report");

const VERSION = require("../package.json").version;

const FOLDER = {
  PS: "photoshop",
  premierepro: "premierepro",
  ID: "indesign",
  AME: "media-encoder",
  aftereffects: "aftereffects",
  AI: "illustrator"
};

function prepareOut(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
    return;
  }
  const marker = path.join(dir, ".cep2uxp.json");
  const entries = fs.readdirSync(dir);
  if (entries.length === 0) return;
  if (!fs.existsSync(marker)) {
    throw new Error("The output folder is not empty and was not created by cep2uxp:\n" + dir + "\nChoose a different folder.");
  }
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function selectHosts(cepHosts, hostFlag) {
  const { hosts, unknown } = dedupeHosts(cepHosts);
  if (!hosts.length) {
    throw new Error("No known host was found in CSXS/manifest.xml: " + unknown.join(", "));
  }
  if (!hostFlag) return { hosts, unknown };
  const spec = resolveHostToken(hostFlag);
  if (!spec) throw new Error("Unknown host: " + hostFlag);
  const selected = hosts.filter((host) => host.app === spec.app);
  if (!selected.length) {
    throw new Error(spec.label + " is not listed in this CEP manifest. Found: " + hosts.map((host) => host.label).join(", "));
  }
  return { hosts: selected, unknown };
}

function migrate(options) {
  const inputDir = path.resolve(options.input);
  const outDir = path.resolve(options.out);
  if (!fs.existsSync(inputDir) || !fs.statSync(inputDir).isDirectory()) {
    throw new Error("Input folder was not found:\n" + inputDir);
  }
  if (options.strategy && !["native", "webview", "hybrid", "auto"].includes(options.strategy)) {
    throw new Error("Strategy must be native, webview, or hybrid.");
  }

  const located = findExtension(inputDir);
  const extensionRoot = located.root;
  const insideSelected = outDir === inputDir || outDir.startsWith(inputDir + path.sep);
  const insideExtension = outDir === extensionRoot || outDir.startsWith(extensionRoot + path.sep);
  if (insideSelected || insideExtension) {
    throw new Error("The output folder cannot be inside the folder you selected.");
  }

  const analysis = analyze(extensionRoot);
  if (located.preflight && located.preflight.markers && located.preflight.markers.react) {
    analysis.signals.browserFramework = true;
  }
  const strategy = decide(analysis.signals, options.strategy === "auto" ? undefined : options.strategy);
  const { hosts, unknown } = selectHosts(analysis.manifest.hosts, options.host);
  prepareOut(outDir);

  const locatedItem = extensionRoot === inputDir ? [] : [{
    status: "green",
    kind: "located",
    title: "The CEP extension was found inside the folder you selected",
    detail: extensionRoot,
    file: "",
    line: 0,
    suggestion: ""
  }];
  const othersItem = located.others.length ? [{
    status: "yellow",
    kind: "located",
    title: "More than one CEP extension was found",
    detail: "This run used:\n" + extensionRoot + "\n\nAlso found:\n" + located.others.join("\n"),
    file: "",
    line: 0,
    suggestion: "Select the other extension folder directly if you want that one converted."
  }] : [];

  const unknownItem = unknown.length ? [{
    status: "yellow",
    kind: "unknown-host",
    title: "An unknown CEP host was skipped",
    detail: unknown.join(", "),
    file: "",
    line: 0,
    suggestion: ""
  }] : [];

  const projects = [];
  for (const host of hosts) {
    const items = locatedItem.concat(reportItems(located.preflight)).concat(othersItem).concat(buildItems(analysis, strategy, host)).concat(unknownItem);
    const tally = counts(items);
    const dir = hosts.length === 1 ? outDir : path.join(outDir, FOLDER[host.app] || host.app);
    if (options.reportOnly) {
      fs.mkdirSync(dir, { recursive: true });
      const model = {
        version: VERSION,
        name: analysis.manifest.bundleName || "CEP",
        input: extensionRoot,
        output: dir,
        host,
        strategy,
        counts: tally,
        items
      };
      fs.writeFileSync(path.join(dir, "migration-report.html"), renderReport(model), "utf8");
      fs.writeFileSync(path.join(dir, "migration-report.json"), JSON.stringify({ strategy, counts: tally, items, host: host.app }, null, 2) + "\n", "utf8");
    } else {
      writeProject({
        dir,
        inputDir: extensionRoot,
        manifest: analysis.manifest,
        signals: analysis.signals,
        host,
        strategy,
        items,
        counts: tally,
        version: VERSION
      });
    }
    projects.push({ host, dir, counts: tally, items });
  }

  if (hosts.length > 1) {
    const links = projects.map((project) => {
      const folder = path.basename(project.dir);
      return "<li><a href=\"" + folder + "/migration-report.html\">" + project.host.label + "</a></li>";
    }).join("");
    fs.writeFileSync(path.join(outDir, "migration-report.html"), "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>CEP to UXP</title></head><body><h1>Multiple hosts</h1><p>Add each folder separately in UXP Developer Tool. The Marketplace wants one package per application.</p><ul>" + links + "</ul></body></html>\n", "utf8");
    fs.writeFileSync(path.join(outDir, ".cep2uxp.json"), JSON.stringify({ tool: "cep2uxp", version: VERSION }, null, 2) + "\n", "utf8");
  } else if (options.reportOnly) {
    fs.writeFileSync(path.join(outDir, ".cep2uxp.json"), JSON.stringify({ tool: "cep2uxp", version: VERSION }, null, 2) + "\n", "utf8");
  }

  return {
    version: VERSION,
    input: inputDir,
    extensionRoot,
    out: outDir,
    strategy,
    unknown,
    projects,
    reportOnly: Boolean(options.reportOnly),
    preflight: located.preflight
  };
}

module.exports = { migrate };
