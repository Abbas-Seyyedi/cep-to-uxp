const input = document.getElementById("input");
const located = document.getElementById("located");
const checks = document.getElementById("checks");
const output = document.getElementById("output");
const host = document.getElementById("host");
const strategy = document.getElementById("strategy");
const convert = document.getElementById("convert");
const error = document.getElementById("error");
const results = document.getElementById("results");

const apiKey = document.getElementById("api-key");
const provider = document.getElementById("provider");
const keyHint = document.getElementById("key-hint");
const allowEval = document.getElementById("allow-eval");
const allowFs = document.getElementById("allow-fs");
const extra = document.getElementById("extra");
const useAi = document.getElementById("use-ai");
const aiStatus = document.getElementById("ai-status");
const progress = document.getElementById("progress");
const notice = document.getElementById("notice");
const modeFull = document.getElementById("mode-full");
const modeCalls = document.getElementById("mode-calls");
const maxSections = document.getElementById("max-sections");
const callsOptions = document.getElementById("calls-options");
const cancel = document.getElementById("cancel");

function refreshMode() {
  callsOptions.hidden = !modeCalls.checked;
  maxSections.disabled = !modeFull.checked;
}

const LABELS = { green: "Automated", ai: "AI fix", yellow: "Review", red: "Blocked" };

function joinPath(dir, name) {
  const sep = dir.includes("\\") ? "\\" : "/";
  return dir.replace(/[\\/]+$/, "") + sep + name;
}

function suggestOutput(folder) {
  const trimmed = folder.replace(/[\\/]+$/, "");
  const slash = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
  const base = slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
  const parent = slash >= 0 ? trimmed.slice(0, slash) : "";
  const sep = trimmed.includes("\\") ? "\\" : "/";
  return (parent ? parent + sep : "") + base + "-uxp";
}

function showError(message) {
  error.hidden = !message;
  error.textContent = message || "";
}

function showChecks(preflight) {
  if (!preflight || !preflight.checks) {
    checks.hidden = true;
    checks.innerHTML = "";
    return;
  }
  const label = { ok: "Ready", fix: "Will fix", block: "Stopped" };
  checks.hidden = false;
  checks.innerHTML = preflight.checks.map((entry) => {
    return `<li class="${entry.level}"><strong>${label[entry.level] || entry.level}</strong>${escapeHtml(entry.title)}. ${escapeHtml(entry.detail)}</li>`;
  }).join("");
}

function showNotice(message) {
  notice.hidden = !message;
  notice.textContent = message || "";
}

function describeKey(settings) {
  aiStatus.textContent = settings.hasKey
    ? "A key is saved on this computer. Click Test connection to confirm this service can chat."
    : "No key saved yet.";
}

function formSettings() {
  return {
    apiKey: apiKey.value,
    provider: provider.value === "claude" ? "claude" : "openai",
    mode: modeCalls.checked ? "calls" : "full",
    maxSections: maxSections.value,
    allowEvalScript: allowEval.checked,
    allowFs: allowFs.checked,
    extraInstructions: extra.value
  };
}

function refreshKeyHint() {
  keyHint.textContent = provider.value === "claude"
    ? "Claude key from platform.claude.com. It starts with sk-ant-."
    : "ChatGPT key from platform.openai.com/api-keys. It starts with sk-. A ChatGPT Plus subscription is a different product and does not include this key.";
}

function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderProject(project, reasons) {
  const cards = project.items.map((entry) => {
    const place = entry.file ? `<p class="path">${escapeHtml(entry.file + ":" + entry.line)}</p>` : "";
    const detail = entry.detail ? `<pre>${escapeHtml(entry.detail)}</pre>` : "";
    const suggestion = entry.suggestion ? `<pre>${escapeHtml(entry.suggestion)}</pre>` : "";
    return `<article class="card ${entry.status}">
      <h3><span class="badge">${LABELS[entry.status]}</span>${escapeHtml(entry.title)}</h3>
      ${place}${detail}${suggestion}
    </article>`;
  }).join("");

  const reasonList = reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join("");
  return `<article class="project" data-dir="${escapeHtml(project.dir)}">
    <h2>${escapeHtml(project.host.label)}</h2>
    <div class="stats">
      <span class="stat green">${project.counts.green} automated</span>
      <span class="stat ai">${project.counts.ai || 0} AI fix</span>
      <span class="stat yellow">${project.counts.yellow} review</span>
      <span class="stat red">${project.counts.red} blocked</span>
    </div>
    <ul class="reasons">${reasonList}</ul>
    <div class="actions">
      <button type="button" data-open="${escapeHtml(project.dir)}">Open output folder</button>
      <button type="button" data-open="${escapeHtml(joinPath(project.dir, "migration-report.html"))}">Open report</button>
    </div>
    <ol class="steps">
      <li>Install UXP Developer Tool from the Creative Cloud desktop app.</li>
      <li>Open ${escapeHtml(project.host.label)}.</li>
      <li>In UXP Developer Tool, click Add Plugin and select the output folder.</li>
      <li>Click Load &amp; Watch. Test every AI fix in the host. Yellow and red items still need a manual rewrite.</li>
    </ol>
    ${cards}
  </article>`;
}

document.getElementById("pick-input").addEventListener("click", async () => {
  const folder = await window.cep2uxp.pickFolder("Select the project folder");
  if (!folder) return;
  input.value = folder;
  if (!output.value) output.value = suggestOutput(folder);
  located.hidden = true;
  located.textContent = "";
  showChecks(null);
  showError("");
  const response = await window.cep2uxp.findExtension(folder);
  if (!response.ok) {
    showChecks(response.preflight);
    showError(response.error);
    return;
  }
  const found = response.result;
  const extra = found.others.length ? " (" + (found.others.length + 1) + " found, using this one)" : "";
  located.hidden = false;
  located.textContent = "Will convert: " + found.root + extra;
  showChecks(found.preflight);
});

document.getElementById("pick-output").addEventListener("click", async () => {
  const folder = await window.cep2uxp.pickFolder("Select where to save the UXP project");
  if (!folder) return;
  output.value = folder;
  showError("");
});

convert.addEventListener("click", async () => {
  showError("");
  showNotice("");
  progress.hidden = true;
  results.hidden = true;
  if (!input.value) {
    showError("Choose the project folder first.");
    return;
  }
  if (!output.value) {
    output.value = suggestOutput(input.value);
  }
  convert.disabled = true;
  convert.textContent = "Converting...";
  if (useAi.checked) await window.cep2uxp.saveSettings(formSettings());
  const response = await window.cep2uxp.migrate({
    input: input.value,
    out: output.value,
    host: host.value,
    strategy: strategy.value,
    useAi: useAi.checked
  });
  convert.disabled = false;
  convert.textContent = "Convert";
  cancel.hidden = true;
  cancel.disabled = false;
  progress.hidden = true;
  if (!response.ok) {
    showError(response.error);
    return;
  }
  const result = response.result;
  results.hidden = false;
  results.innerHTML = result.projects.map((project) => renderProject(project, result.strategy.reasons)).join("");
  showNotice(response.notice || "");
  showError(response.warning || "");
});

results.addEventListener("click", (event) => {
  const target = event.target.closest("[data-open]");
  if (!target) return;
  window.cep2uxp.openPath(target.getAttribute("data-open"));
});

window.cep2uxp.version().then((version) => {
  document.getElementById("version").textContent = version;
});

window.cep2uxp.onAiProgress((update) => {
  progress.hidden = false;
  cancel.hidden = false;
  if (update.mode === "full") {
    progress.textContent = "Section " + update.index + " of " + update.total + ": " + update.file + ", " + update.title.toLowerCase();
    convert.textContent = "Rewriting with AI...";
  } else {
    progress.textContent = "AI fix " + update.index + " of " + update.total + ": " + update.title;
    convert.textContent = "Applying AI fixes...";
  }
});

cancel.addEventListener("click", async () => {
  cancel.disabled = true;
  progress.textContent = "Cancelling. Requests in progress will finish first...";
  await window.cep2uxp.cancelAi();
});

modeFull.addEventListener("change", refreshMode);
modeCalls.addEventListener("change", refreshMode);

window.cep2uxp.loadSettings().then((settings) => {
  provider.value = settings.provider === "claude" ? "claude" : "openai";
  allowEval.checked = settings.allowEvalScript !== false;
  allowFs.checked = settings.allowFs !== false;
  extra.value = settings.extraInstructions || "";
  modeCalls.checked = settings.mode === "calls";
  modeFull.checked = settings.mode !== "calls";
  maxSections.value = settings.maxSections || 300;
  refreshMode();
  refreshKeyHint();
  describeKey(settings);
});

provider.addEventListener("change", refreshKeyHint);

document.getElementById("test-ai").addEventListener("click", async () => {
  showError("");
  showNotice("");
  const button = document.getElementById("test-ai");
  button.disabled = true;
  const response = await window.cep2uxp.testAi(formSettings());
  button.disabled = false;
  if (!response.ok) {
    showError(response.error);
    return;
  }
  showNotice("Connection works. The model replied: " + response.reply);
});

document.getElementById("save-ai").addEventListener("click", async () => {
  const settings = await window.cep2uxp.saveSettings(formSettings());
  apiKey.value = "";
  describeKey(settings);
  showError("");
  showNotice("Settings saved.");
});

document.getElementById("clear-ai").addEventListener("click", async () => {
  const settings = await window.cep2uxp.saveSettings({
    ...formSettings(),
    clearKey: true,
    apiKey: ""
  });
  apiKey.value = "";
  describeKey(settings);
});
