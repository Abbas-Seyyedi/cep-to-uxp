const { suggestEval } = require("./suggestions");

function item(status, kind, title, extra) {
  return {
    status,
    kind,
    title,
    detail: "",
    file: "",
    line: 0,
    suggestion: "",
    ...extra
  };
}

function loc(finding) {
  return finding.file + ":" + finding.line;
}

function buildItems(analysis, strategy, host) {
  const items = [];
  const { findings, signals, manifest } = analysis;

  items.push(item("green", "manifest", "manifest.xml was read and manifest.json will be created", {
    detail: manifest.bundleName + " (" + manifest.bundleId + ") version " + manifest.bundleVersion
  }));

  items.push(item("green", "shim", "A CSInterface compatibility layer is installed so the panel can open", {
    detail: "openURLInDefaultBrowser is wired to shell.openExternal. evalScript and cep.fs return an error on purpose instead of pretending to succeed."
  }));

  if (signals.openExternal) {
    const calls = findings.filter((finding) => finding.kind === "openExternal");
    items.push(item("green", "openExternal", "Opening a link in the browser was migrated", {
      detail: calls.map(loc).join("\n")
    }));
  }

  if (signals.inlineCode) {
    items.push(item("green", "inlineCode", "allowCodeGenerationFromStrings was enabled", {
      detail: "Without this permission, HTML onclick handlers and eval do not run in UXP."
    }));
  }

  if (signals.network) {
    items.push(item("yellow", "network", "Network access was opened for all domains", {
      detail: "The panel needs this to load. Restrict the domain list before you publish to the Marketplace."
    }));
  }

  if (strategy.ui === "native") {
    items.push(item("yellow", "css", "HTML and CSS were not checked against the UXP subset", {
      detail: "If the panel is blank or the layout breaks, run again with the WebView strategy so the original UI stays in a WebView."
    }));
  } else {
    items.push(item("green", "webview", "The UI is placed in a local WebView", {
      detail: "Original files stay in the ui folder. Local WebViews in panels need UXP 8 or newer. An older host may show a WebView only inside a dialog."
    }));
  }

  if (signals.jsx) {
    items.push(item("yellow", "jsx", "JSX files do not run in UXP", {
      detail: "ExtendScript has to be rewritten against that host's UXP API. The files are kept in the project for reference."
    }));
  }

  items.push(item("yellow", "theme", "Host theme and version are approximate", {
    detail: "getHostEnvironment no longer returns the live skin colors. Use Spectrum for a native-looking UI. The shim reads uxp.host.version when that API exists."
  }));

  if (host.maturity === "pending") {
    items.push(item("yellow", "host", host.label + " does not yet have a stable public UXP plugin API", {
      detail: host.label === "After Effects"
        ? "Adobe targeted a public UXP beta for After Effects in November 2026. This folder is ready, but do not expect it to load before that API ships. File > Scripts ExtendScripts are not part of this transition."
        : "The public UXP beta for " + host.label + " comes later. The host id is already in the manifest so the folder is ready."
    }));
  } else if (host.maturity === "beta") {
    items.push(item("yellow", "host", host.label + " UXP is still in beta", {
      detail: "If UXP Developer Tool rejects the host id " + host.app + ", copy the id from that app's official UDT template."
    }));
  }

  if (host.cepVersion) {
    items.push(item("yellow", "minVersion", "The UXP minimum version was set to " + host.minVersion, {
      detail: "The CEP range was " + host.cepVersion + ". Older versions of the host cannot load a UXP plugin."
    }));
  }

  const modal = manifest.extensions.some((extension) => /modal/i.test(extension.type));
  if (modal) {
    items.push(item("yellow", "dialog", "A modal dialog was converted to a panel", {
      detail: "UXP builds dialogs with the dialog element. The UI was kept as a panel. Move it to a dialog yourself if it must block the host."
    }));
  }

  if (manifest.extensions.length > 1) {
    items.push(item("yellow", "entrypoints", "The CEP defined more than one extension", {
      detail: "Each one became an entrypoint, but only the first MainPath is wired as the main file."
    }));
  }

  for (const finding of findings) {
    if (finding.kind === "evalScript") {
      if (finding.dynamic) {
        items.push(item("red", "evalScript", "evalScript builds its script string at runtime", {
          file: finding.file,
          line: finding.line,
          detail: finding.snippet,
          dynamic: true,
          suggestion: "The string is created while the plugin runs, so it cannot be rewritten safely. Point this call at the host API yourself."
        }));
      } else {
        const suggestion = suggestEval(finding.literal, analysis.functions, host);
        items.push(item("yellow", "evalScript", "evalScript must be replaced with the host API", {
          file: finding.file,
          line: finding.line,
          detail: finding.snippet,
          suggestion: suggestion || "No matching JSX function was found. The script was:\n" + finding.literal
        }));
      }
    }

    if (finding.kind === "fs") {
      items.push(item(finding.absolute ? "red" : "yellow", "fs", "cep.fs." + finding.method + " has no one-to-one replacement", {
        file: finding.file,
        line: finding.line,
        detail: finding.snippet,
        suggestion: finding.absolute
          ? "An absolute path is outside the UXP sandbox. Ask the user to pick the file and keep a persistent token, or store the file in the plugin data folder."
          : "Move a relative path to localFileSystem.getDataFolder() or getPluginFolder(). The UXP API is asynchronous and does not return {err, data}."
      }));
    }

    if (finding.kind === "resize") {
      items.push(item("red", "resize", "resizeContent does not exist in UXP", {
        file: finding.file,
        line: finding.line,
        detail: finding.snippet,
        suggestion: "Set the size in manifest.json and make the layout flexible. A panel cannot resize itself from code."
      }));
    }

    if (finding.kind === "keyboard") {
      items.push(item("red", "keyboard", "Capturing global keyboard shortcuts is not supported", {
        file: finding.file,
        line: finding.line,
        detail: finding.snippet,
        suggestion: "You can listen for keydown only while focus is inside the panel. You cannot override the host's global shortcuts."
      }));
    }

    if (finding.kind === "flyout") {
      items.push(item("yellow", "flyout", "The flyout menu must be declared in entrypoints.setup", {
        file: finding.file,
        line: finding.line,
        detail: finding.snippet,
        suggestion: "Add the menu items under menuItems in cep2uxp/bootstrap.js. This version does not extract the old CEP menu labels."
      }));
    }

    if (finding.kind === "vulcan") {
      items.push(item("red", "vulcan", "Vulcan cannot talk across Adobe apps in UXP", {
        file: finding.file,
        line: finding.line,
        detail: finding.snippet,
        suggestion: "Plugins can message each other only inside the same host, using ipc from UXP 6 onward. There is no Photoshop-to-Premiere equivalent."
      }));
    }

    if (finding.kind === "cepProcess") {
      items.push(item("red", "process", "cep.process has no equivalent", {
        file: finding.file,
        line: finding.line,
        detail: finding.snippet,
        suggestion: "Launch an external app with shell.openPath or openExternal and the launchProcess permission, or build a hybrid plugin. UXP does not manage PIDs and stdin the way CEP did."
      }));
    }

    if (finding.kind === "node") {
      items.push(item("red", "node", "require(\"" + finding.module + "\") does not exist in UXP", {
        file: finding.file,
        line: finding.line,
        detail: finding.snippet,
        suggestion: "UXP is not Node. Use uxp.storage for files inside the plugin folders. A binary or child_process needs a hybrid plugin or a helper application."
      }));
    }
  }

  if (strategy.hybrid) {
    items.push(item("red", "hybrid", "Native code has to be built separately", {
      detail: "The UXP folder is created so you can open the UI, but no C++ binary is generated. See needs-review/HYBRID.md."
    }));
  }

  return items;
}

function counts(items) {
  return {
    green: items.filter((entry) => entry.status === "green").length,
    ai: items.filter((entry) => entry.status === "ai").length,
    yellow: items.filter((entry) => entry.status === "yellow").length,
    red: items.filter((entry) => entry.status === "red").length
  };
}

module.exports = { buildItems, counts };
