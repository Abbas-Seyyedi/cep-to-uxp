const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { inspect } = require("../src/preflight");
const { findExtension } = require("../src/find-extension");
const { migrate } = require("../src/migrate");
const { portingNotes } = require("../src/preflight");

const sample = path.join(__dirname, "..", "fixtures", "sample-cep");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "cep2uxp-"));
}

const MANIFEST = `<?xml version="1.0" encoding="UTF-8"?>
<ExtensionManifest ExtensionBundleId="com.stackpro.cep" ExtensionBundleVersion="1.1.0" ExtensionBundleName="Stack Pro">
  <ExtensionList><Extension Id="com.stackpro.cep.panel" Version="1.1.0"/></ExtensionList>
  <ExecutionEnvironment><HostList><Host Name="PPRO" Version="[0.0,99.9]"/></HostList></ExecutionEnvironment>
  <DispatchInfoList>
    <Extension Id="com.stackpro.cep.panel">
      <DispatchInfo>
        <Resources><MainPath>./index.html</MainPath></Resources>
        <UI><Type>Panel</Type><Menu>Stack Pro</Menu><Geometry><Size><Width>340</Width><Height>520</Height></Size></Geometry></UI>
      </DispatchInfo>
    </Extension>
  </DispatchInfoList>
</ExtensionManifest>`;

function writeBoltSource(dir, withBuild) {
  fs.writeFileSync(path.join(dir, "cep.config.ts"), `
const config = {
  id: "com.stackpro.cep",
  displayName: "Stack Pro",
  hosts: [{ name: "PPRO", version: "[0.0,99.9]" }],
  parameters: ["--enable-nodejs"],
};
export default config;
`);
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ devDependencies: { "vite-cep-plugin": "2.0.0" } }));
  const jsx = path.join(dir, "src", "jsx", "ppro");
  const ui = path.join(dir, "src", "js", "main");
  fs.mkdirSync(jsx, { recursive: true });
  fs.mkdirSync(ui, { recursive: true });
  fs.mkdirSync(path.join(dir, "src", "js", "lib"), { recursive: true });
  fs.writeFileSync(path.join(jsx, "stack.ts"), "app.enableQE();\nconst item = qe.project.newAdjustmentLayer();\n");
  fs.writeFileSync(path.join(ui, "main.tsx"), "import React from \"react\";\nexport async function run() { return evalTS(\"stackLayers\", \"selected\", {});\n}\n");
  fs.writeFileSync(path.join(dir, "src", "js", "lib", "aesp-license.ts"), "export function initAespLicense() {}\n");
  if (!withBuild) return;
  const built = path.join(dir, "dist", "cep");
  fs.mkdirSync(path.join(built, "CSXS"), { recursive: true });
  fs.writeFileSync(path.join(built, "CSXS", "manifest.xml"), MANIFEST);
  fs.writeFileSync(path.join(built, "index.html"), "<!DOCTYPE html><html><body><div id=\"root\"></div></body></html>\n");
}

test("a built CEP folder is ready to convert", () => {
  const report = inspect(sample);
  assert.equal(report.shape, "built");
  assert.equal(report.extensionRoot, path.resolve(sample));
  assert.equal(report.checks[0].level, "ok");
  assert.ok(report.aiNotes.some((note) => /QE DOM/.test(note)));
});

test("Bolt source without dist/cep stops before conversion", () => {
  const dir = tempDir();
  writeBoltSource(dir, false);
  const report = inspect(dir);
  assert.equal(report.shape, "source");
  assert.equal(report.extensionRoot, "");
  assert.equal(report.config.displayName, "Stack Pro");
  assert.deepEqual(report.config.hosts, ["PPRO"]);
  assert.equal(report.config.node, true);
  assert.ok(report.checks.some((entry) => entry.id === "shape" && entry.level === "block"));
  assert.ok(report.checks.some((entry) => entry.id === "qe" && entry.level === "fix"));
  assert.ok(report.checks.some((entry) => entry.id === "react"));
  assert.ok(report.checks.some((entry) => entry.id === "eval"));
  assert.ok(report.checks.some((entry) => entry.id === "license"));
  assert.throws(() => findExtension(dir), /has not been built|CSXS/);
});

test("Bolt source converts dist/cep and keeps React in a WebView", () => {
  const dir = tempDir();
  const out = tempDir();
  writeBoltSource(dir, true);
  const found = findExtension(dir);
  assert.equal(found.root, path.join(dir, "dist", "cep"));
  assert.equal(found.preflight.shape, "source-built");
  const result = migrate({ input: dir, out, strategy: "auto" });
  assert.equal(result.strategy.ui, "webview");
  assert.equal(result.preflight.extensionRoot, path.join(dir, "dist", "cep"));
  const report = JSON.parse(fs.readFileSync(path.join(out, "migration-report.json"), "utf8"));
  assert.ok(report.items.some((entry) => entry.kind === "preflight" && entry.title === "QE DOM will be removed"));
  assert.match(fs.readFileSync(path.join(out, "index.html"), "utf8"), /<webview/);
  const notes = portingNotes(found.preflight);
  assert.ok(notes.some((note) => /template-import/.test(note)));
  assert.ok(notes.some((note) => /evalTS/.test(note)));
});
