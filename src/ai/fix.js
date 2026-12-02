const fs = require("fs");
const path = require("path");
const { counts } = require("../triage");
const { renderReport, renderCalls } = require("../render-report");
const { isEligible } = require("./eligible");
const { buildTask } = require("./context");
const { applyEdits } = require("./apply");
const { complete } = require("./client");

function safeMessage(error, apiKey) {
  let message = error && error.message ? error.message : String(error);
  if (apiKey) message = message.split(apiKey).join("[redacted]");
  return message;
}

function note(item, text) {
  item.suggestion = item.suggestion ? item.suggestion + "\n\n" + text : text;
}

function refreshReport(dir, host, strategy, items) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const tally = counts(items);
  const version = require("../../package.json").version;
  const model = {
    version,
    name: manifest.name,
    input: dir,
    output: dir,
    host,
    strategy,
    counts: tally,
    items
  };
  fs.mkdirSync(path.join(dir, "needs-review"), { recursive: true });
  fs.writeFileSync(path.join(dir, "migration-report.html"), renderReport(model), "utf8");
  fs.writeFileSync(path.join(dir, "migration-report.json"), JSON.stringify({
    tool: "cep2uxp",
    version,
    output: dir,
    host: host.app,
    strategy,
    counts: tally,
    items
  }, null, 2) + "\n", "utf8");
  fs.writeFileSync(path.join(dir, "needs-review", "calls.md"), renderCalls(items), "utf8");
  return tally;
}

async function fixProject(project, strategy, settings, callbacks) {
  const items = project.items.map((item) => ({ ...item }));
  const scope = {
    evalScript: settings.allowEvalScript !== false,
    fs: settings.allowFs !== false
  };
  const targets = items.filter((item) => isEligible(item, scope));
  const stats = { sent: targets.length, patched: 0, unchanged: 0, failed: 0, errors: [] };
  const run = callbacks.complete || complete;
  const onProgress = callbacks.onProgress || function () {};

  for (let index = 0; index < targets.length; index += 1) {
    const item = targets[index];
    onProgress({
      index: index + 1,
      total: targets.length,
      title: item.title,
      file: item.file
    });
    let task;
    try {
      task = buildTask(project.dir, project.host, item);
    } catch (error) {
      stats.unchanged += 1;
      note(item, "AI skipped this item: " + safeMessage(error, settings.apiKey));
      continue;
    }
    let result;
    try {
      result = await run({
        apiKey: settings.apiKey,
        baseUrl: settings.baseUrl,
        model: settings.model,
        extraInstructions: settings.extraInstructions,
        task
      });
    } catch (error) {
      const message = safeMessage(error, settings.apiKey);
      stats.failed += 1;
      if (!stats.errors.includes(message)) stats.errors.push(message);
      note(item, "AI request failed: " + message);
      continue;
    }
    const confident = result.confidence === "high" || result.confidence === "medium";
    if (result.status !== "patched" || !confident) {
      stats.unchanged += 1;
      note(item, "AI left this unchanged (" + (result.confidence || "unknown") + "): " + (result.summary || "No safe patch."));
      continue;
    }
    try {
      applyEdits(project.dir, result.edits, task.editableFiles);
    } catch (error) {
      stats.unchanged += 1;
      note(item, "AI proposed an edit that was not applied: " + safeMessage(error, settings.apiKey));
      continue;
    }
    stats.patched += 1;
    item.status = "ai";
    item.title = "AI rewrote this " + item.kind + " call";
    item.suggestion = result.summary || "Applied an AI patch. Test it in the host app.";
  }

  const tally = refreshReport(project.dir, project.host, strategy, items);
  return { ...project, items, counts: tally, aiTargets: targets.length, ai: stats };
}

function emptyAi() {
  return { sent: 0, patched: 0, unchanged: 0, failed: 0, errors: [] };
}

async function fixProjects(result, settings, callbacks) {
  const projects = [];
  const ai = emptyAi();
  for (const project of result.projects) {
    const fixed = await fixProject(project, result.strategy, settings, callbacks || {});
    ai.sent += fixed.ai.sent;
    ai.patched += fixed.ai.patched;
    ai.unchanged += fixed.ai.unchanged;
    ai.failed += fixed.ai.failed;
    for (const message of fixed.ai.errors) {
      if (!ai.errors.includes(message)) ai.errors.push(message);
    }
    projects.push(fixed);
  }
  return { ...result, projects, aiTargets: ai.sent, ai };
}

module.exports = { fixProject, fixProjects, refreshReport, safeMessage, emptyAi };
