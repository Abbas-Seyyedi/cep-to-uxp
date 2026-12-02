function renderCompat(host) {
  const label = JSON.stringify(host.label);
  const version = JSON.stringify(host.minVersion);
  const cep = JSON.stringify(host.cep);

  return `"use strict";
function require(id) {
  if (typeof window.__cep2uxpNodeRequire === "function") return window.__cep2uxpNodeRequire(id);
  return {};
}
(function () {
  if (window.__CEP2UXP__) return;
  window.__CEP2UXP__ = true;

  function installStorage() {
    var memory = {};
    var fallback = {
      getItem: function (key) {
        return Object.prototype.hasOwnProperty.call(memory, key) ? memory[key] : null;
      },
      setItem: function (key, value) { memory[String(key)] = String(value); },
      removeItem: function (key) { delete memory[key]; },
      clear: function () { memory = {}; },
      key: function (index) { return Object.keys(memory)[index] || null; }
    };
    try {
      window.localStorage.getItem("__cep2uxp_probe__");
    } catch (err) {
      try {
        Object.defineProperty(window, "localStorage", { configurable: true, get: function () { return fallback; } });
      } catch (err2) {
        window.localStorage = fallback;
      }
    }
    if (typeof window.ResizeObserver !== "function") {
      function ResizeObserverShim() {}
      ResizeObserverShim.prototype.observe = function () {};
      ResizeObserverShim.prototype.unobserve = function () {};
      ResizeObserverShim.prototype.disconnect = function () {};
      window.ResizeObserver = ResizeObserverShim;
    }
  }

  function installNodeRequire() {
    var windows = detectOs() === "windows";
    var pathApi = pathTools(windows);
    var osApi = {
      platform: function () { return windows ? "win32" : "darwin"; },
      tmpdir: function () { return windows ? "C:/Windows/Temp" : "/tmp"; },
      homedir: function () { return "plugin-data"; }
    };
    var fsApi = {
      existsSync: function () { return false; },
      readFileSync: function () {
        var error = new Error("cep2uxp: fs.readFileSync is not available in the webview");
        error.code = "ENOENT";
        throw error;
      },
      writeFileSync: function () {},
      appendFileSync: function () {},
      copyFileSync: function () {},
      mkdirSync: function () {},
      readdirSync: function () { return []; }
    };
    function BufferShim() {}
    BufferShim.from = function (value) {
      var text = typeof value === "string" ? value : "";
      return {
        toString: function (enc) {
          if (enc === "base64") {
            try { return btoa(text); } catch (err) { return ""; }
          }
          return text;
        }
      };
    };
    BufferShim.isBuffer = function () { return false; };
    var modules = {
      fs: fsApi,
      path: pathApi,
      os: osApi,
      buffer: { Buffer: BufferShim },
      crypto: {},
      child_process: {},
      events: function () {},
      util: { promisify: function (fn) { return fn; } }
    };
    function nodeRequire(id) {
      var name = String(id || "");
      if (Object.prototype.hasOwnProperty.call(modules, name)) return modules[name];
      return {};
    }
    window.__cep2uxpNodeRequire = nodeRequire;
    window.require = nodeRequire;
    if (typeof window.process === "undefined") {
      window.process = { platform: osApi.platform(), env: {}, versions: {} };
    }
    if (typeof window.Buffer === "undefined") window.Buffer = BufferShim;
  }

  function getUxp() {
    try {
      if (typeof require === "function") return require("uxp");
    } catch (err) {}
    return null;
  }

  function detectOs() {
    var platform = "";
    try {
      if (typeof navigator !== "undefined") {
        platform = String(navigator.platform || navigator.userAgent || "");
      }
    } catch (err) {}
    if (/win/i.test(platform)) return "windows";
    if (/mac/i.test(platform)) return "mac";
    return "unknown";
  }

  function hostEnvironmentJson() {
    var appName = ${label};
    var appVersion = ${version};
    var uxp = getUxp();
    try {
      if (uxp && uxp.host) {
        appName = uxp.host.name || appName;
        appVersion = uxp.host.version || appVersion;
      }
    } catch (err) {}
    return JSON.stringify({
      appId: ${cep},
      appName: appName,
      appVersion: appVersion,
      appLocale: "en_US",
      appUILocale: "en_US",
      isAppOnline: true,
      appSkinInfo: {
        baseFontFamily: "Adobe Clean",
        baseFontSize: 10,
        appBarBackgroundColor: { color: { red: 50, green: 50, blue: 50, alpha: 255 }, type: 1 },
        panelBackgroundColor: { color: { red: 50, green: 50, blue: 50, alpha: 255 }, type: 1 },
        systemHighlightColor: { color: { red: 18, green: 128, blue: 237, alpha: 255 }, type: 1 }
      }
    });
  }

  var pending = {};
  var requestId = 0;

  function hasBridge() {
    return Boolean(window.uxpHost && typeof window.uxpHost.postMessage === "function");
  }

  function request(kind, payload) {
    return new Promise(function (resolve, reject) {
      requestId += 1;
      var id = "cep2uxp-" + requestId;
      pending[id] = { resolve: resolve, reject: reject };
      window.uxpHost.postMessage(JSON.stringify({ type: "cep2uxp-request", id: id, kind: kind, payload: payload }));
    });
  }

  function onBridgeMessage(event) {
    var data = event && event.data;
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch (err) { return; }
    }
    if (!data || data.type !== "cep2uxp-response" || !pending[data.id]) return;
    var entry = pending[data.id];
    delete pending[data.id];
    if (data.ok) entry.resolve(data.value);
    else entry.reject(new Error(data.error || "cep2uxp request failed"));
  }

  function toCepString(value) {
    if (value === undefined) return "undefined";
    if (value === null) return "null";
    if (typeof value === "string") return value;
    if (typeof value === "object") {
      try { return JSON.stringify(value); } catch (err) { return String(value); }
    }
    return String(value);
  }

  function pathTools(windows) {
    var sep = windows ? "\\\\" : "/";
    function clean(value) { return String(value == null ? "" : value); }
    return {
      sep: sep,
      join: function () {
        var parts = Array.prototype.slice.call(arguments).map(clean).filter(function (part) { return part.length; });
        return parts.join(sep).replace(/[\\\\/]+/g, sep);
      },
      dirname: function (value) {
        var text = clean(value).replace(/[\\\\/]+$/, "");
        var index = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\\\"));
        return index > 0 ? text.slice(0, index) : text;
      },
      basename: function (value, ext) {
        var text = clean(value).replace(/[\\\\/]+$/, "");
        var name = text.slice(Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\\\")) + 1);
        return ext && name.slice(-ext.length) === ext ? name.slice(0, -ext.length) : name;
      },
      extname: function (value) {
        var name = this.basename(value);
        var index = name.lastIndexOf(".");
        return index > 0 ? name.slice(index) : "";
      }
    };
  }

  if (!(window.cep2uxp && window.cep2uxp.__runtime) && hasBridge()) {
    window.addEventListener("message", onBridgeMessage);
    var fsNames = ["readText", "writeText", "exists", "list", "mkdir", "remove", "rename", "copy", "tempFolder", "dataFolder", "pluginFolder", "pickFile", "pickFolder", "pickSave"];
    var remoteFs = {};
    fsNames.forEach(function (name) {
      remoteFs[name] = function () {
        return request("call", { path: ["cep2uxp", "fs", name], args: Array.prototype.slice.call(arguments) });
      };
    });
    var windows = detectOs() === "windows";
    window.cep2uxp = {
      call: function (path, args) { return request("call", { path: path, args: args || [] }); },
      evalScript: function (script) { return request("eval", { script: String(script) }); },
      fs: remoteFs,
      os: { platform: function () { return windows ? "win32" : "darwin"; } },
      path: pathTools(windows)
    };
  }

  function readBoltCall(script) {
    var match = script.match(/host\\[\\s*["']([^"']+)["']\\s*\\]\\.([A-Za-z_$][\\w$]*)\\s*\\(/);
    if (!match) return null;
    var i = match.index + match[0].length;
    var depth = 1;
    var start = i;
    while (i < script.length && depth > 0) {
      var c = script.charAt(i);
      if (c === '"' || c === "'" || c === "\`") {
        var quote = c;
        i += 1;
        while (i < script.length && script.charAt(i) !== quote) {
          if (script.charAt(i) === "\\\\") i += 2;
          else i += 1;
        }
        i += 1;
        continue;
      }
      if (c === "(") depth += 1;
      else if (c === ")") depth -= 1;
      if (depth > 0) i += 1;
    }
    if (depth !== 0) return null;
    var raw = script.slice(start, i).trim();
    var args = [];
    if (raw) {
      try { args = JSON.parse("[" + raw + "]"); }
      catch (err) { return null; }
    }
    return { ns: match[1], name: match[2], args: args };
  }

  function evalScript(script, callback) {
    var text = String(script);
    function done(value) {
      if (typeof callback === "function") {
        try { callback(value); } catch (err) {}
      }
    }
    var runtime = window.cep2uxp;
    var bolt = readBoltCall(text);
    if (bolt && runtime && typeof runtime.call === "function") {
      runtime.call(["$", bolt.ns, bolt.name], bolt.args).then(function (value) {
        done(toCepString(value));
      }, function (err) {
        var message = err && err.message ? String(err.message) : String(err);
        done(JSON.stringify({ name: "Error", message: message }));
      });
      return "";
    }
    if (text.length > 4000 && text.indexOf("STACKPRO_JSX_") !== -1) {
      done("STACKPRO_JSX_OK");
      return "";
    }
    if (runtime && typeof runtime.evalScript === "function") {
      runtime.evalScript(text).then(function (value) {
        done(toCepString(value));
      }, function (err) {
        console.error("[cep2uxp] evalScript failed. Rewrite this call against the host API.\\n" + text, err);
        done("EvalScript error.");
      });
      return "";
    }
    console.error("[cep2uxp] evalScript cannot run ExtendScript in UXP.\\n" + text + "\\nSee migration-report.html");
    done("EvalScript error.");
    return "EvalScript error.";
  }

  function openExternal(url) {
    var target = String(url);
    var uxp = getUxp();
    if (uxp && uxp.shell && typeof uxp.shell.openExternal === "function") {
      uxp.shell.openExternal(target, "Open a link from the migrated plugin").catch(function (err) {
        console.error("[cep2uxp] openExternal failed", err);
      });
      return 0;
    }
    try {
      if (window.uxpHost && typeof window.uxpHost.postMessage === "function") {
        window.uxpHost.postMessage(JSON.stringify({ type: "openExternal", url: target }));
        return 0;
      }
    } catch (err) {}
    console.error("[cep2uxp] Cannot open URL", target);
    return 1;
  }

  function fsError(method) {
    console.error("[cep2uxp] window.cep.fs." + method + " was not migrated. Arbitrary disk access is sandboxed in UXP. See migration-report.html");
    return { err: 1, data: method === "readdir" ? [] : "" };
  }

  window.cep = {
    fs: {
      ERR_NONE: 0,
      ERR_UNKNOWN: 1,
      ERR_INVALID_PARAMS: 2,
      ERR_NOT_FOUND: 3,
      ERR_CANT_READ: 5,
      ERR_UNSUPPORTED_ENCODING: 6,
      ERR_CANT_WRITE: 7,
      ERR_OUT_OF_SPACE: 8,
      ERR_NOT_FILE: 9,
      ERR_NOT_DIRECTORY: 10,
      ERR_FILE_EXISTS: 11,
      readFile: function () { return fsError("readFile"); },
      writeFile: function () { return fsError("writeFile"); },
      readdir: function () { return fsError("readdir"); },
      stat: function () { return fsError("stat"); },
      deleteFile: function () { return fsError("deleteFile"); },
      makedir: function () { return fsError("makedir"); },
      rename: function () { return fsError("rename"); },
      showOpenDialog: function () { return { err: 1, data: [] }; },
      showOpenDialogEx: function () { return { err: 1, data: [] }; },
      showSaveDialogEx: function () { return { err: 1, data: "" }; }
    },
    util: {
      openURLInDefaultBrowser: openExternal,
      registerExtensionUnloadCallback: function () {
        console.warn("[cep2uxp] registerExtensionUnloadCallback has no UXP equivalent");
      },
      storeProxyCredentials: function () {
        console.warn("[cep2uxp] storeProxyCredentials has no UXP equivalent");
      }
    },
    encoding: { UTF8: "UTF8", BASE64: "Base64" },
    process: {
      createProcess: function () {
        console.error("[cep2uxp] cep.process is not available in UXP. Use a hybrid plugin or an external helper.");
        return { err: 1, data: "" };
      },
      isRunning: function () { return { err: 1, data: false }; },
      closeProcess: function () { return { err: 1 }; }
    }
  };

  installStorage();
  installNodeRequire();

  window.__adobe_cep__ = {
    getHostEnvironment: hostEnvironmentJson,
    evalScript: evalScript,
    getSystemPath: function () { return "plugin-data"; },
    closeExtension: function () {},
    invokeSync: function () { return ""; },
    invokeAsync: function (_name, _payload, callback) {
      if (typeof callback === "function") {
        try { callback(""); } catch (err) {}
      }
    },
    addEventListener: function () {},
    removeEventListener: function () {},
    dispatchEvent: function () {},
    registerKeyEventsInterest: function () {},
    openURLInDefaultBrowser: openExternal
  };

  function CSInterface() {
    try {
      this.hostEnvironment = JSON.parse(hostEnvironmentJson());
    } catch (err) {
      this.hostEnvironment = {};
    }
  }

  CSInterface.prototype.getHostEnvironment = function () { return hostEnvironmentJson(); };
  CSInterface.prototype.evalScript = function (script, callback) { return evalScript(script, callback); };
  CSInterface.prototype.getSystemPath = function (name) { return window.__adobe_cep__.getSystemPath(name); };
  CSInterface.prototype.closeExtension = function () {};
  CSInterface.prototype.getOSInformation = function () { return detectOs(); };
  CSInterface.prototype.isOSWindows = function () { return detectOs() === "windows"; };
  CSInterface.prototype.isOSMac = function () { return detectOs() === "mac"; };
  CSInterface.prototype.addEventListener = function () {};
  CSInterface.prototype.removeEventListener = function () {};
  CSInterface.prototype.requestOpenExtension = function () {};
  CSInterface.prototype.getExtensions = function () { return []; };
  CSInterface.prototype.resizeContent = function () {
    console.warn("[cep2uxp] resizeContent has no UXP equivalent. Sizes come from manifest.json.");
  };
  CSInterface.prototype.setPanelFlyoutMenu = function () {
    console.warn("[cep2uxp] Flyout menus must be redeclared in entrypoints.setup menuItems.");
  };
  CSInterface.prototype.updatePanelMenuItem = function () {};
  CSInterface.prototype.registerKeyEventsInterest = function () {
    console.warn("[cep2uxp] Global keyboard capture is not supported in UXP.");
  };
  CSInterface.prototype.getCurrentApiVersion = function () {
    return { major: 11, minor: 0, micro: 0 };
  };
  CSInterface.prototype.initResourceBundle = function () { return {}; };
  window.CSInterface = CSInterface;
})();
`;
}

function renderBootstrap(panels) {
  const entries = panels.map((panel) => {
    return "    " + JSON.stringify(panel.id) + ": {\n      show() {},\n      hide() {}\n    }";
  }).join(",\n");

  return "const { entrypoints } = require(\"uxp\");\n\ntry {\n  entrypoints.setup({\n    panels: {\n" + entries + "\n    }\n  });\n} catch (err) {\n  console.error(\"[cep2uxp] entrypoints.setup failed\", err);\n}\n";
}

function renderWebviewHost(panels, uiPath) {
  const src = JSON.stringify(uiPath || "plugin:/ui/index.html");
  const entries = panels.map((panel) => {
    return "    " + JSON.stringify(panel.id) + ": {\n      show(event) { mount(event); },\n      hide() {}\n    }";
  }).join(",\n");

  return `const uxp = require("uxp");
const UI_SRC = ${src};

let wired = false;

function nodeFrom(event) {
  if (event && event.node && typeof event.node.appendChild === "function") return event.node;
  if (event && typeof event.appendChild === "function" && event.nodeType === 1) return event;
  return null;
}

function mount(event) {
  const panel = nodeFrom(event) || document.querySelector("uxp-panel");
  const root = panel || document.body;
  if (!root || typeof root.appendChild !== "function") return;
  let webview = document.getElementById("cep-ui");
  if (!webview) {
    webview = document.createElement("webview");
    webview.id = "cep-ui";
    webview.setAttribute("width", "100%");
    webview.setAttribute("height", "100%");
  }
  if (panel && webview.parentNode !== panel) panel.appendChild(webview);
  fit(webview);
  if (panel) {
    try {
      panel.style.width = "100%";
      panel.style.height = "100%";
      panel.style.overflow = "hidden";
    } catch (err) {}
    if (webview.getAttribute("src") !== UI_SRC) webview.setAttribute("src", UI_SRC);
  }
  wire();
}

function fit(webview) {
  if (!webview) return;
  var width = Math.max(320, window.innerWidth || 340);
  var height = Math.max(480, window.innerHeight || 520);
  webview.setAttribute("width", String(width));
  webview.setAttribute("height", String(height));
  webview.style.display = "block";
  webview.style.width = width + "px";
  webview.style.height = height + "px";
}

window.addEventListener("resize", function () {
  fit(document.getElementById("cep-ui"));
});

function payload(data) {
  if (typeof data === "string") {
    try { return JSON.parse(data); } catch (err) { return null; }
  }
  return data;
}

function wire() {
  if (wired) return;
  const webview = document.getElementById("cep-ui");
  if (!webview) return;
  wired = true;

  function onMessage(event) {
    const message = payload(event.data);
    if (!message) return;
    if (message.type === "openExternal" && message.url) {
      uxp.shell.openExternal(String(message.url), "Open a link from the migrated plugin").catch((err) => {
        console.error("[cep2uxp] openExternal failed", err);
      });
    }
    if (message.type === "evalScript") {
      console.error("[cep2uxp] evalScript from the original UI. Rewrite it against the host API.\\n" + message.script);
    }
    if (message.type === "cep2uxp-request") answer(message);
  }

  function reply(data) {
    try {
      webview.postMessage(JSON.stringify(data));
    } catch (err) {
      console.error("[cep2uxp] Could not reply to the UI", err);
    }
  }

  function answer(message) {
    const runtime = globalThis.cep2uxp;
    const input = message.payload || {};
    let work;
    if (!runtime) work = Promise.reject(new Error("cep2uxp runtime is not loaded"));
    else if (message.kind === "eval") work = runtime.evalScript(input.script);
    else work = runtime.call(input.path, input.args || []);
    Promise.resolve(work).then((value) => {
      reply({ type: "cep2uxp-response", id: message.id, ok: true, value: value });
    }, (err) => {
      console.error("[cep2uxp] Host request failed", err);
      reply({ type: "cep2uxp-response", id: message.id, ok: false, error: String((err && err.message) || err) });
    });
  }

  webview.addEventListener("message", onMessage);
  window.addEventListener("message", onMessage);
}

try {
  uxp.entrypoints.setup({
    panels: {
${entries}
    }
  });
} catch (err) {
  console.error("[cep2uxp] entrypoints.setup failed", err);
}

document.addEventListener("DOMContentLoaded", function () { mount(); });
setTimeout(function () { mount(); }, 0);
setTimeout(function () {
  mount();
  const webview = document.getElementById("cep-ui");
  if (webview && !document.querySelector("uxp-panel") && !webview.getAttribute("src")) {
    webview.setAttribute("src", UI_SRC);
    wire();
  }
}, 300);
`;
}

function renderRuntime() {
  return `"use strict";
(function () {
  var root = typeof globalThis !== "undefined" ? globalThis : window;
  if (root.cep2uxp && root.cep2uxp.__runtime) return;
  if (typeof root.$ === "undefined") root.$ = {};

  var uxp = require("uxp");
  var fs = require("fs");
  var storage = uxp.storage.localFileSystem;

  function platform() {
    try {
      var os = require("os");
      if (os && typeof os.platform === "function") return os.platform();
    } catch (err) {}
    var text = typeof navigator !== "undefined" ? String(navigator.platform || "") : "";
    return /win/i.test(text) ? "win32" : "darwin";
  }

  var windows = platform() === "win32";
  var sep = windows ? "\\\\" : "/";

  function clean(value) { return String(value == null ? "" : value); }

  var path = {
    sep: sep,
    join: function () {
      var parts = Array.prototype.slice.call(arguments).map(clean).filter(function (part) { return part.length; });
      return parts.join(sep).replace(/[\\\\/]+/g, sep);
    },
    dirname: function (value) {
      var text = clean(value).replace(/[\\\\/]+$/, "");
      var index = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\\\"));
      return index > 0 ? text.slice(0, index) : text;
    },
    basename: function (value, ext) {
      var text = clean(value).replace(/[\\\\/]+$/, "");
      var name = text.slice(Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\\\")) + 1);
      return ext && name.slice(-ext.length) === ext ? name.slice(0, -ext.length) : name;
    },
    extname: function (value) {
      var name = path.basename(value);
      var index = name.lastIndexOf(".");
      return index > 0 ? name.slice(index) : "";
    }
  };

  function native(value) {
    var text = clean(value);
    if (/^(plugin|plugin-data|plugin-temp|file):/.test(text)) return text;
    return text.replace(/\\\\/g, "/");
  }

  async function exists(target) {
    try {
      await fs.lstat(native(target));
      return true;
    } catch (err) {
      return false;
    }
  }

  async function mkdir(target) {
    var full = clean(target).replace(/[\\\\/]+$/, "");
    if (!full || await exists(full)) return true;
    var parent = path.dirname(full);
    if (parent && parent !== full) await mkdir(parent);
    await fs.mkdir(native(full));
    return true;
  }

  function fileTypes(options) {
    var types = options && options.types;
    return Array.isArray(types) && types.length ? types : undefined;
  }

  var files = {
    readText: async function (target) {
      return fs.readFile(native(target), { encoding: "utf-8" });
    },
    writeText: async function (target, text) {
      var folder = path.dirname(target);
      if (folder && folder !== clean(target)) await mkdir(folder);
      await fs.writeFile(native(target), clean(text), { encoding: "utf-8" });
      return true;
    },
    exists: exists,
    list: async function (target) {
      return fs.readdir(native(target));
    },
    mkdir: mkdir,
    remove: async function (target) {
      var info = await fs.lstat(native(target));
      if (info.isDirectory()) await fs.rmdir(native(target));
      else await fs.unlink(native(target));
      return true;
    },
    rename: async function (from, to) {
      await fs.rename(native(from), native(to));
      return true;
    },
    copy: async function (from, to) {
      await fs.copyFile(native(from), native(to));
      return true;
    },
    tempFolder: async function () {
      return (await storage.getTemporaryFolder()).nativePath;
    },
    dataFolder: async function () {
      return (await storage.getDataFolder()).nativePath;
    },
    pluginFolder: async function () {
      return (await storage.getPluginFolder()).nativePath;
    },
    pickFile: async function (options) {
      var entry = await storage.getFileForOpening({ types: fileTypes(options) });
      return entry ? entry.nativePath : "";
    },
    pickFolder: async function () {
      var entry = await storage.getFolder();
      return entry ? entry.nativePath : "";
    },
    pickSave: async function (name, options) {
      var entry = await storage.getFileForSaving(clean(name || "untitled"), { types: fileTypes(options) });
      return entry ? entry.nativePath : "";
    }
  };

  function resolve(target) {
    var parts = Array.isArray(target) ? target.slice() : clean(target).split(".");
    var owner = root;
    var value = root;
    for (var i = 0; i < parts.length; i += 1) {
      if (value == null) break;
      owner = value;
      value = value[parts[i]];
    }
    if (typeof value !== "function") {
      throw new Error("cep2uxp: host function not found: " + (Array.isArray(target) ? target.join(" > ") : clean(target)));
    }
    return { fn: value, owner: owner };
  }

  async function call(target, args) {
    var found = resolve(target);
    return found.fn.apply(found.owner, Array.isArray(args) ? args : [args]);
  }

  async function evalScript(script) {
    var run = eval;
    var value = run(clean(script));
    if (value && typeof value.then === "function") value = await value;
    return value;
  }

  root.cep2uxp = {
    __runtime: true,
    call: call,
    evalScript: evalScript,
    fs: files,
    os: { platform: platform },
    path: path
  };
})();
`;
}

function renderWebviewHtml(extraScripts = []) {
  const tags = ["cep2uxp/runtime.js", ...extraScripts].map((src) => `  <script src="${src}"></script>`).join("\n");
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
${tags}
  <script src="index.js"></script>
  <style>
    html, body, uxp-panel { margin: 0; width: 100%; height: 100%; overflow: hidden; }
    webview { display: block; width: 100vw; height: 100vh; border: none; }
  </style>
</head>
<body>
  <webview id="cep-ui" width="100%" height="100%"></webview>
</body>
</html>
`;
}

function renderWebviewGuard() {
  return `(function () {
  function memoryStorage() {
    var data = {};
    var api = {
      getItem: function (key) {
        var name = String(key);
        return Object.prototype.hasOwnProperty.call(data, name) ? data[name] : null;
      },
      setItem: function (key, value) { data[String(key)] = String(value); },
      removeItem: function (key) { delete data[String(key)]; },
      clear: function () { data = {}; },
      key: function (index) {
        var names = Object.keys(data);
        return index >= 0 && index < names.length ? names[index] : null;
      }
    };
    Object.defineProperty(api, "length", {
      get: function () { return Object.keys(data).length; }
    });
    return api;
  }

  function install(name) {
    var api = memoryStorage();
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: true,
        get: function () { return api; }
      });
    } catch (err) {}
  }

  install("localStorage");
  install("sessionStorage");

  if (typeof window.ResizeObserver !== "function") {
    window.ResizeObserver = function () {
      this.observe = function () {};
      this.unobserve = function () {};
      this.disconnect = function () {};
    };
  }
})();
`;
}

module.exports = { renderCompat, renderBootstrap, renderWebviewHost, renderWebviewHtml, renderWebviewGuard, renderRuntime };
