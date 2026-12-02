const { app, BrowserWindow, dialog, ipcMain, shell } = require("electron");
const path = require("path");
const { migrate } = require("../src/migrate");
const { findExtension } = require("../src/find-extension");
const { fixProjects } = require("../src/ai/fix");
const { rewriteProjects } = require("../src/ai/rewrite");
const { testConnection, chatWarning } = require("../src/ai/client");
const { readSettings, writeSettings, PROVIDERS } = require("./settings");

function createWindow() {
  const window = new BrowserWindow({
    width: 1040,
    height: 900,
    minWidth: 860,
    minHeight: 720,
    title: "CEP to UXP",
    backgroundColor: "#f4f5f7",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  window.setMenuBarVisibility(false);
  window.loadFile(path.join(__dirname, "..", "app", "index.html"));
}

app.whenReady().then(createWindow);

app.on("window-all-closed", () => {
  app.quit();
});

ipcMain.handle("version", () => require("../package.json").version);

ipcMain.handle("find-extension", async (_event, folder) => {
  try {
    return { ok: true, result: findExtension(folder) };
  } catch (error) {
    return { ok: false, error: error.message || String(error), preflight: error.preflight || null };
  }
});

ipcMain.handle("pick-folder", async (_event, title) => {
  const result = await dialog.showOpenDialog({
    title: title || "Select a folder",
    properties: ["openDirectory"]
  });
  if (result.canceled || !result.filePaths.length) return "";
  return result.filePaths[0];
});

function redact(message, apiKey) {
  const text = message || "";
  return apiKey ? text.split(apiKey).join("[redacted]") : text;
}

function publicSettings() {
  const settings = readSettings(app.getPath("userData"));
  return {
    hasKey: Boolean(settings.apiKey),
    provider: settings.provider,
    mode: settings.mode,
    maxSections: settings.maxSections,
    allowEvalScript: settings.allowEvalScript,
    allowFs: settings.allowFs,
    extraInstructions: settings.extraInstructions
  };
}

function rewriteSummary(ai) {
  if (!ai || !ai.sent) {
    return "AI did not change any code. No CEP, Node, or ExtendScript section was found.";
  }
  return "AI rewrote " + ai.patched + " of " + ai.sent + " section" + (ai.sent === 1 ? "" : "s") + ". " +
    ai.unchanged + " needed no change or could not be ported, " + ai.failed + " failed. Open the report for the details, then load the plugin in UXP Developer Tool and test it.";
}

let running = null;

ipcMain.handle("cancel-ai", () => {
  if (running) running.abort();
  return true;
});

function aiSummary(ai) {
  if (!ai || !ai.sent) {
    return "AI did not change any code. No selected call was eligible. Node, resize, keyboard, process, and scripts built at runtime stay blocked.";
  }
  return "AI checked " + ai.sent + " call" + (ai.sent === 1 ? "" : "s") + ": " +
    ai.patched + " patched, " + ai.unchanged + " left unchanged, " + ai.failed + " failed.";
}

ipcMain.handle("load-settings", () => publicSettings());

ipcMain.handle("save-settings", (_event, incoming) => {
  const current = readSettings(app.getPath("userData"));
  const typed = incoming && typeof incoming.apiKey === "string" ? incoming.apiKey : "";
  const apiKey = incoming && incoming.clearKey ? "" : (typed || current.apiKey);
  writeSettings(app.getPath("userData"), {
    apiKey,
    provider: incoming && incoming.provider,
    mode: incoming && incoming.mode,
    maxSections: incoming && incoming.maxSections,
    allowEvalScript: incoming && incoming.allowEvalScript,
    allowFs: incoming && incoming.allowFs,
    extraInstructions: incoming && incoming.extraInstructions
  });
  return publicSettings();
});

ipcMain.handle("test-ai", async (_event, incoming) => {
  const current = readSettings(app.getPath("userData"));
  const typed = incoming && typeof incoming.apiKey === "string" ? incoming.apiKey : "";
  const apiKey = typed || current.apiKey;
  const chosen = incoming && (incoming.provider === "claude" || incoming.provider === "openai")
    ? incoming.provider
    : current.provider;
  const endpoint = PROVIDERS[chosen] || PROVIDERS.openai;
  if (!apiKey) return { ok: false, error: "Paste an API key first." };
  try {
    const result = await testConnection({ apiKey, baseUrl: endpoint.baseUrl, model: endpoint.model });
    return { ok: true, reply: result.reply };
  } catch (error) {
    return { ok: false, error: redact(error.message || String(error), apiKey) };
  }
});

ipcMain.handle("migrate", async (event, options) => {
  try {
    const result = migrate(options);
    if (!options || !options.useAi) return { ok: true, result };
    const settings = readSettings(app.getPath("userData"));
    if (!settings.apiKey) {
      return {
        ok: true,
        result,
        notice: "AI fixes were skipped because no API key is saved."
      };
    }
    const blocked = chatWarning(settings.baseUrl);
    if (blocked) {
      return { ok: true, result, notice: blocked };
    }
    if (settings.mode !== "calls") {
      running = new AbortController();
      try {
        const rewritten = await rewriteProjects(result, settings, {
          signal: running.signal,
          onProgress(progress) {
            event.sender.send("ai-progress", { ...progress, mode: "full" });
          }
        });
        const cancelled = running.signal.aborted;
        return {
          ok: true,
          result: rewritten,
          notice: (cancelled ? "Cancelled. Finished sections were kept. " : "") + rewriteSummary(rewritten.ai),
          warning: rewritten.ai.failed ? rewritten.ai.errors.filter((text) => text !== "Cancelled.").slice(0, 3).join("\n\n") : ""
        };
      } finally {
        running = null;
      }
    }
    if (!settings.allowEvalScript && !settings.allowFs) {
      return {
        ok: true,
        result,
        notice: "AI fixes were skipped because both call types are turned off."
      };
    }
    const fixed = await fixProjects(result, settings, {
      onProgress(progress) {
        event.sender.send("ai-progress", progress);
      }
    });
    return {
      ok: true,
      result: fixed,
      notice: aiSummary(fixed.ai),
      warning: fixed.ai.failed ? fixed.ai.errors.slice(0, 3).join("\n\n") : ""
    };
  } catch (error) {
    return { ok: false, error: error.message || String(error) };
  }
});

ipcMain.handle("open-path", async (_event, target) => {
  if (!target) return "";
  return shell.openPath(target);
});
