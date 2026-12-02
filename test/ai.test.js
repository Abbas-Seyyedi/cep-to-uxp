const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { migrate } = require("../src/migrate");
const { applyEdits } = require("../src/ai/apply");
const { complete, parseAiResult } = require("../src/ai/client");
const { isEligible } = require("../src/ai/eligible");
const { fixProject } = require("../src/ai/fix");
const { readSettings, writeSettings } = require("../electron/settings");

const sample = path.join(__dirname, "..", "fixtures", "sample-cep");

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "cep2uxp-ai-"));
}

test("parseAiResult reads fenced JSON", () => {
  const parsed = parseAiResult("```json\n{\"status\":\"patched\",\"confidence\":\"high\",\"summary\":\"done\",\"edits\":[{\"file\":\"a.js\",\"search\":\"x\",\"replace\":\"y\"}]}\n```");
  assert.equal(parsed.status, "patched");
  assert.equal(parsed.edits[0].replace, "y");
  assert.throws(() => parseAiResult("{\"status\":\"maybe\",\"edits\":[]}"), /patched or blocked/);
});

test("complete retries when json mode is rejected", async () => {
  const calls = [];
  const fetchImpl = async (_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(Boolean(body.response_format));
    assert.equal(options.headers.Authorization, "Bearer test-key");
    if (body.response_format) {
      return { ok: false, status: 400, text: async () => "response_format is not supported" };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        choices: [{ message: { content: "{\"status\":\"blocked\",\"confidence\":\"high\",\"summary\":\"no\",\"edits\":[]}" } }]
      })
    };
  };
  const result = await complete({
    apiKey: "test-key",
    baseUrl: "https://example.invalid/v1",
    model: "m",
    task: { finding: { kind: "evalScript" } },
    fetchImpl
  });
  assert.deepEqual(calls, [true, false]);
  assert.equal(result.status, "blocked");
});

test("applyEdits requires one exact match inside an allowed file", () => {
  const root = tempDir();
  fs.writeFileSync(path.join(root, "main.js"), "alpha\nbeta\nalpha\n", "utf8");
  assert.throws(() => applyEdits(root, [{ file: "main.js", search: "alpha", replace: "z" }], ["main.js"]), /2 times/);
  fs.writeFileSync(path.join(root, "main.js"), "only once\n", "utf8");
  applyEdits(root, [{ file: "main.js", search: "only once", replace: "replaced" }], ["main.js"]);
  assert.equal(fs.readFileSync(path.join(root, "main.js"), "utf8"), "replaced\n");
  assert.throws(() => applyEdits(root, [{ file: "../outside.js", search: "a", replace: "b" }], ["../outside.js"]), /outside/);
  fs.writeFileSync(path.join(root, "manifest.json"), "{}\n", "utf8");
  assert.throws(() => applyEdits(root, [{ file: "manifest.json", search: "{}", replace: "x" }], ["manifest.json"]), /not allowed/);
});

test("fixProject patches a literal evalScript and leaves resize alone", async () => {
  const out = tempDir();
  const result = migrate({ input: sample, out });
  const project = result.projects[0];
  assert.ok(project.items.some((item) => item.kind === "resize" && !isEligible(item)));
  assert.ok(project.items.some((item) => item.dynamic && !isEligible(item)));
  assert.ok(project.items.filter(isEligible).every((item) => item.kind === "evalScript" || item.kind === "fs"));

  const seen = [];
  const fixed = await fixProject(project, result.strategy, {
    apiKey: "test-key",
    baseUrl: "https://example.invalid/v1",
    model: "test"
  }, {
    async complete(options) {
      seen.push(options.task.finding.kind);
      if (options.task.finding.kind === "fs") {
        return { status: "blocked", confidence: "high", summary: "Absolute path needs a picker.", edits: [] };
      }
      const source = fs.readFileSync(path.join(out, "js", "main.js"), "utf8");
      const marker = "csInterface.evalScript(\"getDocName()\"";
      const start = source.lastIndexOf("\n", source.indexOf(marker)) + 1;
      const end = source.indexOf("});", source.indexOf(marker));
      return {
        status: "patched",
        confidence: "high",
        summary: "Replaced getDocName with the Photoshop DOM.",
        edits: [{
          file: options.task.editableFiles[0],
          search: source.slice(start, end + 3),
          replace: "const { app, core } = require(\"photoshop\");\ncore.executeAsModal(async () => {\n  const doc = app.activeDocument;\n  document.getElementById(\"result\").textContent = doc ? doc.name : \"\";\n}, { commandName: \"getDocName\" });"
        }]
      };
    }
  });

  const source = fs.readFileSync(path.join(out, "js", "main.js"), "utf8");
  assert.match(source, /require\("photoshop"\)/);
  assert.match(source, /resizeContent/);
  assert.match(source, /cep\.fs\.readFile/);
  assert.ok(fixed.items.some((item) => item.status === "ai"));
  assert.ok(fixed.items.some((item) => item.kind === "resize" && item.status === "red"));
  assert.match(fs.readFileSync(path.join(out, "migration-report.html"), "utf8"), /AI fix/);
  assert.deepEqual(seen, ["evalScript", "fs"]);
});

test("request errors redact the API key and a low-confidence edit is not applied", async () => {
  const out = tempDir();
  const result = migrate({ input: sample, out });
  const before = fs.readFileSync(path.join(out, "js", "main.js"), "utf8");
  const failed = await fixProject(result.projects[0], result.strategy, {
    apiKey: "secret-key-value",
    baseUrl: "https://example.invalid/v1",
    model: "test"
  }, {
    async complete() {
      throw new Error("provider said secret-key-value is invalid");
    }
  });
  const report = JSON.stringify(failed.items);
  assert.match(report, /\[redacted\]/);
  assert.doesNotMatch(report, /secret-key-value/);

  const cautious = await fixProject(result.projects[0], result.strategy, {
    apiKey: "test-key",
    baseUrl: "https://example.invalid/v1",
    model: "test"
  }, {
    async complete() {
      return { status: "patched", confidence: "low", summary: "Not sure this API exists.", edits: [] };
    }
  });
  assert.equal(fs.readFileSync(path.join(out, "js", "main.js"), "utf8"), before);
  assert.match(JSON.stringify(cautious.items), /left this unchanged/);
  assert.ok(cautious.items.every((item) => item.status !== "ai"));
});

test("settings stay in the user data folder", () => {
  const dir = tempDir();
  const saved = writeSettings(dir, { apiKey: "abc", provider: "claude" });
  assert.equal(saved.apiKey, "abc");
  assert.equal(saved.provider, "claude");
  assert.equal(saved.baseUrl, "https://api.anthropic.com");
  assert.equal(saved.model, "claude-sonnet-5-5");
  assert.equal(saved.allowEvalScript, true);
  assert.equal(readSettings(dir).model, "claude-sonnet-5-5");
  assert.equal(readSettings(tempDir()).provider, "openai");
  assert.equal(readSettings(tempDir()).model, "gpt-5.6-sol");
  assert.equal(readSettings(tempDir()).baseUrl, "https://api.openai.com/v1");
  const legacy = tempDir();
  fs.writeFileSync(path.join(legacy, "settings.json"), JSON.stringify({
    apiKey: "sk-old",
    baseUrl: "https://api.piapi.ai/v1",
    model: "claude-sonnet-4-6"
  }));
  assert.equal(readSettings(legacy).provider, "claude");
  assert.equal(readSettings(legacy).model, "claude-sonnet-5-5");
  assert.equal(readSettings(legacy).baseUrl, "https://api.anthropic.com");
  assert.equal(readSettings(legacy).apiKey, "sk-old");
  const custom = tempDir();
  const ignored = writeSettings(custom, { apiKey: "abc", baseUrl: "https://example.invalid/v1", model: "demo" });
  assert.equal(ignored.provider, "openai");
  assert.equal(ignored.baseUrl, "https://api.openai.com/v1");
  assert.equal(ignored.model, "gpt-5.6-sol");
});

test("Claude Sonnet uses the Anthropic messages API", async () => {
  let seen;
  const result = await complete({
    apiKey: "sk-ant",
    baseUrl: "https://api.anthropic.com",
    model: "claude-sonnet-5-5",
    task: { finding: { kind: "evalScript" } },
    fetchImpl: async (url, options) => {
      seen = { url, headers: options.headers, body: JSON.parse(options.body) };
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          content: [
            { type: "thinking", thinking: "plan" },
            { type: "text", text: "{\"status\":\"blocked\",\"confidence\":\"high\",\"summary\":\"no\",\"edits\":[]}" }
          ]
        })
      };
    }
  });
  assert.equal(seen.url, "https://api.anthropic.com/v1/messages");
  assert.equal(seen.headers["x-api-key"], "sk-ant");
  assert.equal(seen.headers["anthropic-version"], "2023-06-01");
  assert.equal(seen.body.model, "claude-sonnet-5-5");
  assert.ok(seen.body.system.includes("CEP"));
  assert.equal(seen.body.messages[0].role, "user");
  assert.equal(result.status, "blocked");
});

test("deAPI is rejected before a request, and extra instructions ride along", async () => {
  const { chatWarning, testConnection } = require("../src/ai/client");
  assert.match(chatWarning("https://api.deapi.ai/v1"), /language models/);
  await assert.rejects(() => testConnection({
    apiKey: "k",
    baseUrl: "https://oai.deapi.ai/v1",
    model: "Flux1schnell",
    fetchImpl: async () => { throw new Error("should not be called"); }
  }), /language models/);

  let system = "";
  const result = await complete({
    apiKey: "k",
    baseUrl: "https://example.invalid/v1",
    model: "m",
    extraInstructions: "Keep button labels.",
    task: { finding: { kind: "fs" } },
    fetchImpl: async (_url, options) => {
      system = JSON.parse(options.body).messages[0].content;
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          choices: [{ message: { content: "{\"status\":\"blocked\",\"confidence\":\"high\",\"summary\":\"no\",\"edits\":[]}" } }]
        })
      };
    }
  });
  assert.equal(result.status, "blocked");
  assert.match(system, /Keep button labels/);
});

test("turning both call types off sends nothing", async () => {
  const out = tempDir();
  const result = migrate({ input: sample, out });
  const fixed = await fixProject(result.projects[0], result.strategy, {
    apiKey: "test-key",
    baseUrl: "https://example.invalid/v1",
    model: "test",
    allowEvalScript: false,
    allowFs: false
  }, {
    async complete() {
      throw new Error("should not be called");
    }
  });
  assert.equal(fixed.ai.sent, 0);
  assert.equal(fixed.ai.patched, 0);
});
