const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { migrate } = require("../src/migrate");
const { decide } = require("../src/classify");

const sample = path.join(__dirname, "..", "fixtures", "sample-cep");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "cep2uxp-"));
}

test("native sample becomes a loadable Photoshop UXP project", () => {
  const out = tempDir();
  const result = migrate({ input: sample, out });
  assert.equal(result.strategy.ui, "native");
  assert.equal(result.strategy.hybrid, false);

  const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
  assert.equal(manifest.manifestVersion, 5);
  assert.equal(manifest.host.app, "PS");
  assert.equal(manifest.host.minVersion, "24.0.0");
  assert.equal(manifest.version, "1.2.3");
  assert.equal(manifest.name, "CEP2UXP Sample");
  assert.equal(manifest.main, "index.html");
  assert.equal(manifest.entrypoints[0].id, "com.example.cep2uxp.sample.panel");
  assert.equal(manifest.entrypoints[0].preferredDockedSize.height, 480);
  assert.equal(manifest.entrypoints[0].preferredDockedSize.width, 320);
  assert.equal(manifest.requiredPermissions.allowCodeGenerationFromStrings, true);
  assert.ok(manifest.requiredPermissions.launchProcess.schemes.includes("https"));
  assert.equal(manifest.requiredPermissions.network.domains, "all");

  const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
  assert.match(html, /cep2uxp\/cep-compat\.js/);
  assert.match(html, /cep2uxp\/bootstrap\.js/);
  const compat = fs.readFileSync(path.join(out, "js", "CSInterface.js"), "utf8");
  assert.match(compat, /Replaced by cep2uxp/);
  assert.doesNotMatch(compat, /ORIGINAL_CSINTERFACE/);
  assert.equal(fs.readFileSync(path.join(out, "icons", "icon.png")).subarray(0, 4).toString("hex"), "89504e47");

  const report = JSON.parse(fs.readFileSync(path.join(out, "migration-report.json"), "utf8"));
  const evals = report.items.filter((entry) => entry.kind === "evalScript");
  assert.equal(evals.length, 2);
  assert.ok(evals.some((entry) => entry.status === "yellow" && /activeDocument/.test(entry.suggestion)));
  assert.ok(evals.some((entry) => entry.status === "red"));
  assert.ok(report.items.some((entry) => entry.kind === "fs" && entry.status === "red"));
  assert.ok(report.items.some((entry) => entry.kind === "resize" && entry.status === "red"));
  assert.ok(report.items.some((entry) => entry.kind === "openExternal" && entry.status === "green"));
  assert.ok(fs.existsSync(path.join(out, "jsx", "host.jsx")));
  assert.ok(!fs.existsSync(path.join(out, "CSXS", "manifest.xml")));

  execFileSync(process.execPath, ["--check", path.join(out, "cep2uxp", "cep-compat.js")]);
  execFileSync(process.execPath, ["--check", path.join(out, "cep2uxp", "bootstrap.js")]);

  migrate({ input: sample, out });
  assert.ok(fs.existsSync(path.join(out, "manifest.json")));
});

test("iframe UI is wrapped in a webview", () => {
  const input = tempDir();
  const out = tempDir();
  fs.mkdirSync(path.join(input, "CSXS"), { recursive: true });
  fs.writeFileSync(path.join(input, "CSXS", "manifest.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<ExtensionManifest ExtensionBundleId="com.example.webview" ExtensionBundleVersion="1.0.0" ExtensionBundleName="Web View">
  <ExtensionList><Extension Id="com.example.webview.panel" Version="1.0.0"/></ExtensionList>
  <ExecutionEnvironment><HostList><Host Name="PPRO" Version="[25.0,99.9]"/></HostList></ExecutionEnvironment>
  <DispatchInfoList>
    <Extension Id="com.example.webview.panel">
      <DispatchInfo>
        <Resources><MainPath>./index.html</MainPath></Resources>
        <UI><Type>Panel</Type><Menu>Web</Menu></UI>
      </DispatchInfo>
    </Extension>
  </DispatchInfoList>
</ExtensionManifest>`);
  fs.writeFileSync(path.join(input, "index.html"), "<!DOCTYPE html><html><body><iframe src=\"https://example.com\"></iframe></body></html>");

  const result = migrate({ input, out });
  assert.equal(result.strategy.ui, "webview");
  const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
  assert.equal(manifest.host.app, "premierepro");
  assert.equal(manifest.requiredPermissions.webview.allow, "yes");
  const shell = fs.readFileSync(path.join(out, "index.html"), "utf8");
  assert.match(shell, /<webview/);
  assert.match(shell, /uxp-panel/);
  assert.doesNotMatch(shell, /src="plugin:/);
  const hostJs = fs.readFileSync(path.join(out, "index.js"), "utf8");
  assert.match(hostJs, /uxp-panel/);
  assert.match(hostJs, /innerWidth/);
  assert.match(shell, /100vh/);
  assert.match(hostJs, /plugin:\/ui\/index\.html/);
  const uiHtml = fs.readFileSync(path.join(out, "ui", "index.html"), "utf8");
  assert.ok(uiHtml.indexOf("webview-guard.js") !== -1 && uiHtml.indexOf("webview-guard.js") < uiHtml.indexOf("cep-compat.js"));
  execFileSync(process.execPath, ["--check", path.join(out, "ui", "cep2uxp", "webview-guard.js")]);
  assert.match(fs.readFileSync(path.join(out, "ui", "index.html"), "utf8"), /<iframe/);
  assert.match(fs.readFileSync(path.join(out, "ui", "index.html"), "utf8"), /cep-compat\.js/);
  assert.doesNotMatch(fs.readFileSync(path.join(out, "ui", "index.html"), "utf8"), /bootstrap\.js/);
  assert.ok(fs.existsSync(path.join(out, "ui", "cep2uxp", "cep-compat.js")));
  execFileSync(process.execPath, ["--check", path.join(out, "index.js")]);
});

test("node builtins are marked hybrid and do not pretend to run", () => {
  const input = tempDir();
  const out = tempDir();
  fs.mkdirSync(path.join(input, "CSXS"), { recursive: true });
  fs.writeFileSync(path.join(input, "CSXS", "manifest.xml"), `<?xml version="1.0" encoding="UTF-8"?>
<ExtensionManifest ExtensionBundleId="com.example.hybrid" ExtensionBundleVersion="1.0.0" ExtensionBundleName="Hybrid">
  <ExtensionList><Extension Id="com.example.hybrid.panel" Version="1.0.0"/></ExtensionList>
  <ExecutionEnvironment><HostList><Host Name="PHXS" Version="24.0"/><Host Name="PPRO" Version="25.0"/></HostList></ExecutionEnvironment>
  <DispatchInfoList>
    <Extension Id="com.example.hybrid.panel">
      <DispatchInfo>
        <Resources><MainPath>./index.html</MainPath>
          <CEFCommandLine><Parameter>--enable-nodejs</Parameter></CEFCommandLine>
        </Resources>
        <UI><Type>Panel</Type><Menu>Hybrid</Menu></UI>
      </DispatchInfo>
    </Extension>
  </DispatchInfoList>
</ExtensionManifest>`);
  fs.writeFileSync(path.join(input, "index.html"), "<!DOCTYPE html><html><head></head><body><script src=\"main.js\"></script></body></html>");
  fs.writeFileSync(path.join(input, "main.js"), "const child = require(\"child_process\");\n");

  const result = migrate({ input, out });
  assert.equal(result.strategy.hybrid, true);
  assert.equal(result.projects.length, 2);
  assert.ok(fs.existsSync(path.join(out, "photoshop", "needs-review", "HYBRID.md")));
  assert.ok(fs.existsSync(path.join(out, "premierepro", "manifest.json")));
  const ps = JSON.parse(fs.readFileSync(path.join(out, "photoshop", "manifest.json"), "utf8"));
  const pr = JSON.parse(fs.readFileSync(path.join(out, "premierepro", "manifest.json"), "utf8"));
  assert.equal(ps.host.app, "PS");
  assert.equal(pr.host.app, "premierepro");
  const report = JSON.parse(fs.readFileSync(path.join(out, "photoshop", "migration-report.json"), "utf8"));
  assert.ok(report.items.some((entry) => entry.kind === "node" && entry.status === "red"));
});

test("strategy override and host filter", () => {
  assert.equal(decide({ iframe: true }, "native").ui, "native");
  assert.equal(decide({ nodeBuiltin: true }).hybrid, true);
  const out = tempDir();
  const result = migrate({ input: sample, out, host: "photoshop", strategy: "webview" });
  assert.equal(result.strategy.ui, "webview");
  assert.equal(result.projects.length, 1);
  assert.equal(result.projects[0].host.app, "PS");
});

test("a project folder is searched for the built CEP extension", () => {
  const project = tempDir();
  const extension = path.join(project, "dist", "cep");
  fs.mkdirSync(path.join(extension, "CSXS"), { recursive: true });
  fs.mkdirSync(path.join(project, "node_modules", "CSXS"), { recursive: true });
  fs.writeFileSync(path.join(extension, "CSXS", "manifest.xml"), fs.readFileSync(path.join(sample, "CSXS", "manifest.xml")));
  fs.writeFileSync(path.join(extension, "index.html"), "<!DOCTYPE html><html><head></head><body><p>Built panel</p></body></html>");
  fs.writeFileSync(path.join(project, "node_modules", "CSXS", "manifest.xml"), "<ExtensionManifest></ExtensionManifest>");

  const out = tempDir();
  const result = migrate({ input: project, out });
  assert.equal(result.extensionRoot, extension);
  const report = JSON.parse(fs.readFileSync(path.join(out, "migration-report.json"), "utf8"));
  assert.ok(report.items.some((entry) => entry.kind === "located" && entry.status === "green"));
  assert.match(fs.readFileSync(path.join(out, "index.html"), "utf8"), /Built panel/);
  assert.ok(!fs.existsSync(path.join(out, "node_modules")));
});

test("product text stays in English", () => {
  const roots = ["src", "app", "electron"];
  const files = ["README.md", "package.json", "Open CEP to UXP.bat"];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(full);
    }
  }
  for (const root of roots) walk(path.join(__dirname, "..", root));
  for (const file of files) {
    const text = fs.readFileSync(path.isAbsolute(file) ? file : path.join(__dirname, "..", file), "utf8");
    assert.doesNotMatch(text, /[\u0600-\u06FF]/, file);
  }
});

test("refuses to overwrite an unrelated folder", () => {
  const out = tempDir();
  fs.writeFileSync(path.join(out, "keep.txt"), "safe");
  assert.throws(() => migrate({ input: sample, out }), /cep2uxp/);
  assert.equal(fs.readFileSync(path.join(out, "keep.txt"), "utf8"), "safe");
});
