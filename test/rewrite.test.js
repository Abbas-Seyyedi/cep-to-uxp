const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const acorn = require("acorn");
const { migrate } = require("../src/migrate");
const units = require("../src/ai/units");
const { rewriteProject, injectHostScripts } = require("../src/ai/rewrite");
const { parseRewriteResult } = require("../src/ai/client");
const { renderRuntime } = require("../src/render-shim");

const sample = path.join(__dirname, "..", "fixtures", "sample-cep");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "cep2uxp-rw-"));
}

const HOST_CODE = "async function getDocName() {\n  const { app } = require(\"photoshop\");\n  return app.activeDocument ? app.activeDocument.name : \"\";\n}";
const UI_CODE = "async function run() {\n  const result = await cep2uxp.call(\"getDocName\", []);\n  document.getElementById(\"result\").textContent = result;\n  const file = await cep2uxp.fs.readText(\"C:/temp/notes.txt\");\n  return file;\n}";

test("async prepass marks host functions and their callers", () => {
  const source = [
    "(function (thisObj) {",
    "  var getSeq = function getSeq() { return app.project.activeSequence; };",
    "  var pure = function pure(a) { return a + 1; };",
    "  function useSeq() { var s = getSeq(); return s.name; }",
    "  var api = { useSeq: useSeq, pure: pure };",
    "  $.global.api = api;",
    "})(this);"
  ].join("\n");
  const pass = units.asyncPrepass(source);
  assert.deepEqual(pass.asyncNames, ["getSeq", "useSeq"]);
  assert.match(pass.text, /var getSeq = async function getSeq/);
  assert.match(pass.text, /async function useSeq/);
  assert.match(pass.text, /var pure = function pure/);

  const planned = units.chunkFile(pass.text, { role: "host", callNames: pass.asyncNames, max: 120 });
  assert.ok(planned.chunks.length >= 2);
  assert.ok(planned.chunks.every((chunk) => chunk.context.insideFunction));
  assert.ok(planned.chunks.every((chunk) => !/var pure/.test(chunk.code) || /getSeq|useSeq|\$\.global/.test(chunk.code)));
});

test("ExtendScript preprocessor directives are commented out", () => {
  const text = units.preprocessHost("#target premierepro\n#include \"lib.jsx\"\nvar a = 1;\n");
  assert.match(text, /^\/\/ #target premierepro/m);
  assert.doesNotThrow(() => units.parse(text));
});

test("parseRewriteResult accepts fenced code and keeps the original when unchanged", () => {
  const parsed = parseRewriteResult(JSON.stringify({ status: "rewritten", confidence: "high", summary: "ok", code: "```js\nvar a = 2;\n```", usedApis: [] }), "var a = 1;");
  assert.equal(parsed.code, "var a = 2;");
  const same = parseRewriteResult("Here you go: {\"status\":\"unchanged\",\"code\":\"\"}", "var a = 1;");
  assert.equal(same.code, "var a = 1;");
  assert.throws(() => parseRewriteResult("{\"status\":\"rewritten\",\"code\":\"\"}", "x"), /no code/);
});

test("full rewrite ports host and UI code, retries a broken reply, and wires the plugin", async () => {
  const out = tempDir();
  const result = migrate({ input: sample, out });
  const project = result.projects[0];
  const tasks = [];
  const rewritten = await rewriteProject(project, result.strategy, {
    apiKey: "secret-key-value",
    baseUrl: "https://example.invalid/v1",
    model: "test"
  }, {
    async completeRewrite(options) {
      tasks.push({ role: options.task.role, retry: Boolean(options.previous) });
      if (options.task.role === "host") {
        assert.match(options.task.hostReference, /Photoshop UXP API/);
        return { status: "rewritten", confidence: "high", summary: "Ported to the Photoshop DOM.", code: HOST_CODE, usedApis: ["app.activeDocument"] };
      }
      assert.deepEqual(options.task.hostFunctions, ["getDocName"]);
      if (!options.previous) {
        return { status: "rewritten", confidence: "high", summary: "Broken", code: "function run( {", usedApis: [] };
      }
      assert.match(options.previous.error, /no longer parses/);
      return { status: "rewritten", confidence: "high", summary: "Ported the UI calls.", code: UI_CODE, usedApis: ["cep2uxp.call", "cep2uxp.fs.readText"] };
    }
  });

  assert.deepEqual(tasks.filter((task) => task.role === "ui").map((task) => task.retry), [false, true]);
  const hostFile = path.join(out, "cep2uxp", "host", "jsx", "host.js");
  assert.match(fs.readFileSync(hostFile, "utf8"), /async function getDocName/);
  const main = fs.readFileSync(path.join(out, "js", "main.js"), "utf8");
  assert.match(main, /cep2uxp\.call\("getDocName"/);
  assert.doesNotMatch(main, /evalScript/);

  const html = fs.readFileSync(path.join(out, "index.html"), "utf8");
  const order = ["cep2uxp/runtime.js", "cep2uxp/cep-compat.js", "cep2uxp/host/jsx/host.js", "cep2uxp/bootstrap.js"].map((src) => html.indexOf(src));
  assert.ok(order.every((index) => index >= 0), html);
  assert.deepEqual([...order].sort((a, b) => a - b), order);

  const manifest = JSON.parse(fs.readFileSync(path.join(out, "manifest.json"), "utf8"));
  assert.equal(manifest.requiredPermissions.localFileSystem, "fullAccess");
  assert.equal(manifest.requiredPermissions.allowCodeGenerationFromStrings, true);

  assert.equal(rewritten.ai.patched, 2);
  assert.ok(rewritten.items.some((item) => item.kind === "jsx" && item.status === "ai"));
  assert.ok(rewritten.items.some((item) => item.kind === "evalScript" && item.status === "ai"));
  assert.doesNotMatch(fs.readFileSync(path.join(out, "migration-report.json"), "utf8"), /secret-key-value/);
});

test("code that still uses CEP is rejected and the file stays as it was", async () => {
  const out = tempDir();
  const result = migrate({ input: sample, out });
  const before = fs.readFileSync(path.join(out, "js", "main.js"), "utf8");
  const rewritten = await rewriteProject(result.projects[0], result.strategy, {
    apiKey: "k",
    baseUrl: "https://example.invalid/v1",
    model: "test"
  }, {
    async completeRewrite(options) {
      if (options.task.role === "host") throw new Error("provider said k-secret failed");
      return { status: "rewritten", confidence: "high", summary: "still CEP", code: "function run() { csInterface.evalScript(\"x\"); }", usedApis: [] };
    }
  });
  assert.equal(fs.readFileSync(path.join(out, "js", "main.js"), "utf8"), before);
  const item = rewritten.items.find((entry) => entry.kind === "rewrite" && entry.file === "js/main.js");
  assert.equal(item.status, "red");
  assert.match(item.detail, /still uses evalScript/);
  assert.ok(rewritten.items.some((entry) => entry.kind === "jsx" && entry.status === "yellow"));
});

test("the runtime calls namespaced host functions and awaits evalScript", async () => {
  const code = renderRuntime();
  assert.doesNotThrow(() => acorn.parse(code, { ecmaVersion: "latest" }));
  const context = {
    console,
    navigator: { platform: "Win32" },
    require(name) {
      if (name === "uxp") return { storage: { localFileSystem: {} } };
      if (name === "fs") return {};
      if (name === "os") return { platform: () => "win32" };
      throw new Error("unexpected " + name);
    }
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(code, context);
  vm.runInContext("$['com.demo'] = { add: async function (a, b) { return a + b; } }; function hello() { return 'hi'; }", context);
  assert.equal(await context.cep2uxp.call(["$", "com.demo", "add"], [2, 3]), 5);
  assert.equal(await context.cep2uxp.call("hello", []), "hi");
  assert.equal(await context.cep2uxp.evalScript("$['com.demo'].add(1, 1)"), 2);
  assert.equal(context.cep2uxp.path.join("C:\\a", "b", "c.txt"), "C:\\a\\b\\c.txt");
  await assert.rejects(() => context.cep2uxp.call("missing", []), /not found/);
});

test("host scripts go right after the compatibility layer", () => {
  const html = "<head>\n<!-- cep2uxp -->\n<script src=\"../cep2uxp/runtime.js\"></script>\n<script src=\"../cep2uxp/cep-compat.js\"></script>\n<script src=\"app.js\"></script>";
  const next = injectHostScripts(html, ["../cep2uxp/host/jsx/index.js"]);
  assert.ok(next.indexOf("host/jsx/index.js") > next.indexOf("cep-compat.js"));
  assert.ok(next.indexOf("host/jsx/index.js") < next.indexOf("app.js"));
  assert.equal(injectHostScripts(next, ["x.js"]), next);
});
