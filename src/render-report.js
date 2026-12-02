function escapeHtml(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const STATUS_LABEL = {
  green: "Automated",
  ai: "AI fix",
  yellow: "Review",
  red: "Blocked"
};

function renderReport(model) {
  const groups = ["green", "ai", "yellow", "red"].map((status) => {
    const entries = model.items.filter((entry) => entry.status === status);
    const cards = entries.map((entry) => {
      const place = entry.file ? entry.file + ":" + entry.line : "";
      return `<article class="card ${status}">
        <header><span class="badge">${STATUS_LABEL[status]}</span><h3>${escapeHtml(entry.title)}</h3></header>
        ${place ? `<p class="path">${escapeHtml(place)}</p>` : ""}
        ${entry.detail ? `<pre>${escapeHtml(entry.detail)}</pre>` : ""}
        ${entry.suggestion ? `<pre class="suggestion">${escapeHtml(entry.suggestion)}</pre>` : ""}
      </article>`;
    }).join("\n");
    return `<section><h2>${STATUS_LABEL[status]} · ${entries.length}</h2>${cards || "<p>None.</p>"}</section>`;
  }).join("\n");

  const total = model.counts.green + (model.counts.ai || 0) + model.counts.yellow + model.counts.red;
  const auto = total ? Math.round((model.counts.green / total) * 100) : 0;
  const reasons = model.strategy.reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join("");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Migration report: ${escapeHtml(model.name)}</title>
  <style>
    :root { color-scheme: light; }
    body { margin: 0; font-family: "Segoe UI", sans-serif; background: #f4f5f7; color: #1c1c1f; }
    main { max-width: 920px; margin: 0 auto; padding: 32px 20px 64px; }
    h1 { font-size: 28px; margin-bottom: 8px; }
    h2 { margin-top: 36px; }
    p, li { line-height: 1.6; }
    .muted { color: #5c5c66; }
    .stats { display: flex; gap: 12px; flex-wrap: wrap; margin: 20px 0; }
    .stat { background: #fff; border: 1px solid #e2e3e8; border-radius: 12px; padding: 12px 16px; min-width: 120px; }
    .stat b { display: block; font-size: 24px; }
    .green b { color: #0e7a45; }
    .ai b { color: #1a56db; }
    .yellow b { color: #8a6508; }
    .red b { color: #b42318; }
    .card { background: #fff; border: 1px solid #e2e3e8; border-radius: 12px; padding: 14px 16px; margin: 10px 0; }
    .card header { display: flex; gap: 10px; align-items: center; }
    .card h3 { margin: 0; font-size: 16px; }
    .badge { font-size: 12px; border-radius: 999px; padding: 2px 8px; background: #eee; }
    .green .badge { background: #d8f3e4; }
    .ai .badge { background: #dbe7ff; }
    .yellow .badge { background: #fdecc8; }
    .red .badge { background: #fcd9d6; }
    pre, .path { white-space: pre-wrap; font-family: Consolas, monospace; font-size: 13px; }
    pre { background: #f7f7f8; padding: 10px; border-radius: 8px; overflow: auto; }
    ol li { margin: 8px 0; }
    a { color: #1a56db; }
  </style>
</head>
<body>
<main>
  <h1>${escapeHtml(model.name)}</h1>
  <p class="muted">CEP to UXP · ${escapeHtml(model.host.label)} · ${escapeHtml(model.strategy.ui)} strategy${model.strategy.hybrid ? " + hybrid" : ""}</p>
  <div class="stats">
    <div class="stat"><b>${auto}%</b>automated</div>
    <div class="stat green"><b>${model.counts.green}</b>automated</div>
    <div class="stat ai"><b>${model.counts.ai || 0}</b>AI fix</div>
    <div class="stat yellow"><b>${model.counts.yellow}</b>review</div>
    <div class="stat red"><b>${model.counts.red}</b>blocked</div>
  </div>
  <p>Automated items were rewritten by fixed rules. AI fix items were patched from your API and still need a test in the host app. Yellow and red items were not changed.</p>
  <h2>Strategy</h2>
  <ul>${reasons}</ul>
  <h2>Open it in the Adobe app</h2>
  <ol>
    <li>Install UXP Developer Tool from the Creative Cloud desktop app and turn on Developer Mode.</li>
    <li>Open ${escapeHtml(model.host.label)}. After Effects and Illustrator cannot load third-party UXP plugins until their public betas ship.</li>
    <li>In UXP Developer Tool, click Add Plugin and select this folder: <span class="path">${escapeHtml(model.output)}</span></li>
    <li>Click Load &amp; Watch. The panel opens from that app's Plugins menu.</li>
    <li>If you edit manifest.json, click Unload and then Load again. Reload does not pick up manifest changes.</li>
    <li>In the UXP Developer Tool console, search for <span class="path">[cep2uxp]</span>. Those lines are the buttons that still need a host API.</li>
  </ol>
  ${groups}
</main>
</body>
</html>
`;
}

function renderCalls(items) {
  const STATUS_WORD = { red: "Blocked", ai: "AI fix", yellow: "Review" };
  const lines = ["# Review items", ""];
  for (const entry of items.filter((item) => item.status !== "green")) {
    lines.push("## " + (STATUS_WORD[entry.status] || "Review") + " — " + entry.title);
    if (entry.file) lines.push(entry.file + ":" + entry.line);
    if (entry.detail) lines.push("", entry.detail);
    if (entry.suggestion) lines.push("", entry.suggestion);
    lines.push("");
  }
  return lines.join("\n");
}

function renderHybrid() {
  return `# Hybrid

This CEP extension depends on Node or cep.process. UXP has neither, and this tool does not generate a C++ file.

What to do next:

1. Open this folder in UXP Developer Tool and try the automated parts.
2. Move each red Node or process call into a hybrid plugin (C++ / .uxpaddon) or a helper application.
3. Premiere already supports hybrid plugins. Photoshop can use them with manifest version 5. InDesign hybrid plugins are planned for summer 2027.
4. Until then, those buttons log an error. Use this report as the list of remaining work.
`;
}

module.exports = { renderReport, renderCalls, renderHybrid };
