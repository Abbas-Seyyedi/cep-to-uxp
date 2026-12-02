const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const acorn = require("acorn");
const { migrate } = require("../src/migrate");
const { rewriteProject } = require("../src/ai/rewrite");
const { extractFunctions, prepareSourceFile, stripFunction } = require("../src/ai/source-functions");
const { renderCompat } = require("../src/render-shim");

const sample = path.join(__dirname, "..", "fixtures", "sample-cep");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "cep2uxp-src-"));
}

const SOURCE = `
export const ping = (name: string): string => {
  return name;
};

export function onlyQe(): void {
  app.enableQE();
  return (qe as any).project;
}

export const place = (file: string): boolean => {
  return app.project.importFiles([file], true, null, false);
};
`;

test("TypeScript host functions are split, and QE-only functions are not ported", () => {
  const functions = extractFunctions(SOURCE).map((fn) => fn.name);
  assert.deepEqual(functions, ["ping", "onlyQe", "place"]);
  const dir = tempDir();
  const file = path.join(dir, "src", "jsx", "host.ts");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, SOURCE);
  const prepared = prepareSourceFile(file, "src/jsx/host.ts", "com.example.test");
  const byName = Object.fromEntries(prepared.functions.map((fn) => [fn.name, fn.kind]));
  assert.equal(byName.ping, "keep");
  assert.equal(byName.onlyQe, "qe");
  assert.equal(byName.place, "port");
  assert.deepEqual(prepared.chunks.map((chunk) => chunk.functionName), ["place"]);
  assert.match(stripFunction(prepared.functions.find((fn) => fn.name === "ping")), /function ping\(name\)/);
});

test("plain TypeScript is stripped, host-shaped helpers are ported, and unstripped functions are sent", () => {
  const text = `
export const framesToSeconds = (frames: number, fps: number): number => frames / fps;

export const bounds = (clip: TrackItem): { start: number; end: number } => {
  const start = (clip as any).start;
  return { start, end: start };
};

export const walk = (item: ProjectItem, callback: (item: ProjectItem) => void) => {
  const len = item.children.numItems;
  for (let i = 0; i < len; i++) callback(item.children[i]);
};

export function box<T extends { id: string }>(value: T): T {
  return value;
}
`;
  const dir = tempDir();
  const file = path.join(dir, "src", "jsx", "helpers.ts");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  const prepared = prepareSourceFile(file, "src/jsx/helpers.ts", "com.example.test");
  const byName = Object.fromEntries(prepared.functions.map((fn) => [fn.name, fn.kind]));
  assert.equal(byName.framesToSeconds, "keep");
  assert.match(stripFunction(prepared.functions.find((fn) => fn.name === "framesToSeconds")), /function framesToSeconds\(frames, fps\) \{\s*return frames \/ fps;/);
  assert.equal(byName.bounds, "keep");
  assert.match(stripFunction(prepared.functions.find((fn) => fn.name === "bounds")), /function bounds\(clip\)/);
  assert.equal(byName.walk, "port");
  assert.equal(byName.box, "types");
  assert.deepEqual(prepared.chunks.map((chunk) => chunk.functionName), ["walk", "box"]);
  assert.equal(prepared.chunks.find((chunk) => chunk.functionName === "box").portKind, "types");
});

test("a source project sends one function and skips the built bundle", async () => {
  const out = tempDir();
  const result = migrate({ input: sample, out });
  const source = tempDir();
  const file = path.join(source, "src", "jsx", "host.ts");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, SOURCE);
  fs.mkdirSync(path.join(out, "assets"), { recursive: true });
  fs.writeFileSync(path.join(out, "assets", "main.cjs"), "evalScript(" + "x".repeat(90000) + ");\n");

  const tasks = [];
  const rewritten = await rewriteProject(result.projects[0], result.strategy, {
    apiKey: "k",
    baseUrl: "https://example.invalid/v1",
    model: "test"
  }, {
    preflight: { selected: source, config: { id: "com.example.test" } },
    async completeRewrite(options) {
      tasks.push(options.task.file);
      assert.doesNotMatch(options.task.section.code, /onlyQe/);
      assert.doesNotMatch(options.task.file, /main\.cjs/);
      if (!options.task.file.endsWith("host.ts")) {
        return { status: "unchanged", confidence: "high", summary: "left", code: options.task.section.code, usedApis: [] };
      }
      const name = /function\s+([A-Za-z_$][\w$]*)|const\s+([A-Za-z_$][\w$]*)/.exec(options.task.section.code);
      const called = name[1] || name[2];
      return {
        status: "rewritten",
        confidence: "high",
        summary: "ported " + called,
        code: "async function " + called + "() { return true; }",
        usedApis: ["ppro.Project.getActiveProject"]
      };
    }
  });

  assert.deepEqual(tasks.filter((task) => task.endsWith("host.ts")), ["src/jsx/host.ts"]);
  assert.ok(!tasks.some((task) => task.includes("main.cjs")));
  const host = fs.readFileSync(path.join(out, "cep2uxp", "host", "src", "jsx", "host.js"), "utf8");
  assert.match(host, /async function place\(\)/);
  assert.match(host, /function ping\(name\)/);
  assert.match(host, /QE DOM is not available/);
  assert.match(host, /com\.example\.test/);
  assert.doesNotThrow(() => acorn.parse(host, { ecmaVersion: "latest" }));
  assert.ok(rewritten.items.some((item) => item.kind === "source"));
  assert.equal(tasks.filter((task) => task.endsWith("host.ts")).length, 1);
});

test("evalTS host calls are dispatched without evaluating ExtendScript", async () => {
  const code = renderCompat({ label: "Premiere Pro", minVersion: "25.6.0", cep: "PPRO" });
  assert.doesNotThrow(() => acorn.parse(code, { ecmaVersion: "latest" }));
  const context = { console, navigator: { platform: "Win32" } };
  context.window = context;
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(code, context);
  let called = null;
  context.cep2uxp = {
    call: async (target, args) => {
      called = { target, args };
      return { ok: true };
    },
    evalScript: async () => {
      throw new Error("raw evalScript should not run");
    }
  };
  const script = 'try{var res = host["com.stackpro.cep"].stackLayers({"action":"selected"}, 2); JSON.stringify(res);}catch(e){}';
  const value = await new Promise((resolve) => {
    context.CSInterface.prototype.evalScript(script, resolve);
  });
  assert.deepEqual(JSON.parse(JSON.stringify(called.target)), ["$", "com.stackpro.cep", "stackLayers"]);
  assert.deepEqual(JSON.parse(JSON.stringify(called.args)), [{ action: "selected" }, 2]);
  assert.equal(value, "{\"ok\":true}");
});
