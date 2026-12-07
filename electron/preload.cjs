const { contextBridge, ipcRenderer } = require("electron");

const ALLOWED_LOG_CATEGORIES = new Set(["application", "actions", "files", "state", "errors"]);
const ALLOWED_LOG_LEVELS = new Set(["TRACE", "DEBUG", "INFO", "WARN", "ERROR", "FATAL"]);

let startupReadySent = false;
contextBridge.exposeInMainWorld("glyphStartup", Object.freeze({
  ready(details = {}) {
    if (startupReadySent || (details?.status !== "ready" && details?.status !== "error")) return;
    startupReadySent = true;
    ipcRenderer.send("glyph:startup-ready", {
      status: details.status,
      language: details.language === "ru" || details.language === "en" ? details.language : null,
      theme: details.theme === "light" || details.theme === "dark" ? details.theme : null
    });
  }
}));

if (process.argv.includes("--glyph-window-chrome")) {
  contextBridge.exposeInMainWorld("glyphWindowChrome", Object.freeze({
    minimize: () => ipcRenderer.send("glyph:window-command", "minimize"),
    toggleMaximized: () => ipcRenderer.send("glyph:window-command", "toggle-maximized"),
    close: () => ipcRenderer.send("glyph:window-command", "close"),
    onMaximizedChange(callback) {
      if (typeof callback !== "function") return () => {};
      const listener = (_event, maximized) => callback(maximized === true);
      ipcRenderer.on("glyph:window-maximized", listener);
      ipcRenderer.send("glyph:window-command", "get-maximized");
      return () => ipcRenderer.removeListener("glyph:window-maximized", listener);
    }
  }));
}

// ClariSoft reseeds MSVCRT rand from system uptime on every selection draw.
contextBridge.exposeInMainWorld("glyphSystemTickCount", () => {
  const tick = ipcRenderer.sendSync("glyph:get-system-tick-count");
  if (!Number.isFinite(tick)) throw new Error("System uptime is unavailable.");
  return tick >>> 0;
});

contextBridge.exposeInMainWorld("glyphFonts", Object.freeze({
  list() {
    return ipcRenderer.invoke("glyph:list-fonts");
  },
  render(request) {
    return ipcRenderer.invoke("glyph:render-font", request);
  }
}));

contextBridge.exposeInMainWorld('glyphGraphics', Object.freeze({
  read: request => ipcRenderer.invoke('glyph:read-graphic', request),
}));

contextBridge.exposeInMainWorld("glyphVersions", Object.freeze({
  list() { return ipcRenderer.invoke('glyph:versions-list'); },
  get(id) { return ipcRenderer.invoke('glyph:versions-get', id); },
  save(request) { return ipcRenderer.invoke('glyph:versions-save', request); },
  rename(request) { return ipcRenderer.invoke('glyph:versions-rename', request); },
  remove(id) { return ipcRenderer.invoke('glyph:versions-remove', id); },
}));

contextBridge.exposeInMainWorld('glyphTemplateLibrary', Object.freeze({
  choose: () => ipcRenderer.invoke('glyph:library-choose'),
  read: request => ipcRenderer.invoke('glyph:library-read', request),
  preview: request => ipcRenderer.invoke('glyph:library-preview', request),
  finalize: request => ipcRenderer.invoke('glyph:library-finalize', request),
  save: id => ipcRenderer.invoke('glyph:library-save', id),
}));

contextBridge.exposeInMainWorld("glyphPrinter", Object.freeze({
  checkWebMonitor(request) { return ipcRenderer.invoke("glyph:printer-check-web-monitor", request); },
  listJobs(request) { return ipcRenderer.invoke("glyph:printer-list-jobs", request); },
  downloadJob(request) { return ipcRenderer.invoke("glyph:printer-download-job", request); },
  uploadJob(request) { return ipcRenderer.invoke("glyph:printer-upload-job", request); },
  deleteJob(request) { return ipcRenderer.invoke("glyph:printer-delete-job", request); },
  readConfiguration(request) {
    return ipcRenderer.invoke("glyph:printer-read-configuration", request);
  },
  applyChanges(request) {
    return ipcRenderer.invoke("glyph:printer-apply-changes", request);
  }
}));

function normalizeLogPayload(payload = {}) {
  const category = ALLOWED_LOG_CATEGORIES.has(payload.category) ? payload.category : "application";
  const normalizedLevel = String(payload.level || "INFO").toUpperCase();
  return {
    category,
    level: ALLOWED_LOG_LEVELS.has(normalizedLevel) ? normalizedLevel : "INFO",
    event: String(payload.event || "UNSPECIFIED_RENDERER_EVENT").slice(0, 160),
    message: String(payload.message || "").slice(0, 2000),
    source: String(payload.source || "renderer").slice(0, 160),
    timestamp: payload.timestamp || new Date().toISOString(),
    details: payload.details ?? null
  };
}

contextBridge.exposeInMainWorld("glyphLogger", Object.freeze({
  log(payload) {
    ipcRenderer.send("glyph:log", normalizeLogPayload(payload));
  },
  getInfo() {
    return ipcRenderer.invoke("glyph:get-log-info");
  },
  flush() {
    return ipcRenderer.invoke("glyph:flush-logs");
  }
}));
