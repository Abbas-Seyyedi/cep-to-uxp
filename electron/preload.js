const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("cep2uxp", {
  version: () => ipcRenderer.invoke("version"),
  pickFolder: (title) => ipcRenderer.invoke("pick-folder", title),
  findExtension: (folder) => ipcRenderer.invoke("find-extension", folder),
  migrate: (options) => ipcRenderer.invoke("migrate", options),
  openPath: (target) => ipcRenderer.invoke("open-path", target),
  loadSettings: () => ipcRenderer.invoke("load-settings"),
  saveSettings: (settings) => ipcRenderer.invoke("save-settings", settings),
  testAi: (settings) => ipcRenderer.invoke("test-ai", settings),
  cancelAi: () => ipcRenderer.invoke("cancel-ai"),
  onAiProgress: (callback) => {
    const listener = (_event, progress) => callback(progress);
    ipcRenderer.on("ai-progress", listener);
    return () => ipcRenderer.removeListener("ai-progress", listener);
  }
});
