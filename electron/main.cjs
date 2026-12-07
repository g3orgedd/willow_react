const { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, shell } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createFileLogger, createSessionId } = require("./logger.cjs");

const APP_PROTOCOL = "glyph";
const APP_HOST = "app";
const STARTUP_READY_TIMEOUT_MS = 15000;
let fileLogger = null;
let quitAfterLogFlush = false;
let logFlushInProgress = false;

if (app.isPackaged) {
  for (const option of ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address']) {
    app.commandLine.removeSwitch(option);
  }
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_PROTOCOL,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

function getDevServerUrl() {
  if (app.isPackaged) return null;
  const arg = process.argv.find((value) => value.startsWith("--dev-url="));
  return arg ? arg.slice("--dev-url=".length) : process.env.VITE_DEV_SERVER_URL || null;
}

function getDistDir() {
  return path.resolve(__dirname, "..", "dist");
}

function getWindowIconPath() {
  const distIconPath = path.join(getDistDir(), "resourses", "Icons", "icon.ico");
  if (fs.existsSync(distIconPath)) return distIconPath;
  return path.join(__dirname, "..", "public", "resourses", "Icons", "icon.ico");
}

function resolveAppProtocolPath(requestUrl) {
  const url = new URL(requestUrl);
  const distDir = getDistDir();
  const rawPathname = decodeURIComponent(url.pathname || "/");
  const relativePath = rawPathname === "/"
    ? "index.html"
    : rawPathname.replace(/^\/+/, "");
  const filePath = path.resolve(distDir, relativePath);

  const normalizedDist = distDir.toLowerCase();
  const normalizedFile = filePath.toLowerCase();
  if (normalizedFile !== normalizedDist && !normalizedFile.startsWith(`${normalizedDist}${path.sep}`)) {
    throw new Error(`Blocked path outside app bundle: ${requestUrl}`);
  }

  return filePath;
}

function registerAppProtocol() {
  protocol.handle(APP_PROTOCOL, (request) => {
    const filePath = resolveAppProtocolPath(request.url);
    return net.fetch(pathToFileURL(filePath).toString());
  });
}

function isAllowedNavigation(url, devServerUrl) {
  if (devServerUrl && url.startsWith(devServerUrl)) return true;
  return url.startsWith(`${APP_PROTOCOL}://${APP_HOST}/`);
}

function logMain(category, event, message, details = null, level = "INFO") {
  if (!fileLogger) {
    if (level === "ERROR" || level === "FATAL") console.error(`[${event}] ${message}`, details);
    return Promise.resolve();
  }
  return fileLogger.log({
    category,
    event,
    message,
    details,
    level,
    source: "electron-main"
  });
}

function initializeFileLogging() {
  const logsDirectory = path.join(app.getPath("userData"), "logs");
  fileLogger = createFileLogger({
    baseDir: logsDirectory,
    sessionId: createSessionId(),
    appVersion: app.getVersion()
  });

  ipcMain.on("glyph:log", (event, payload) => {
    const rendererDetails = {
      ...(payload?.details && typeof payload.details === "object" ? payload.details : { value: payload?.details }),
      renderer: {
        webContentsId: event.sender.id,
        url: event.sender.getURL()
      }
    };
    fileLogger.log({
      category: payload?.category,
      event: payload?.event,
      message: payload?.message,
      details: rendererDetails,
      level: payload?.level,
      timestamp: payload?.timestamp,
      source: payload?.source || "renderer"
    });
  });

  ipcMain.handle("glyph:get-log-info", () => fileLogger.getInfo());
  ipcMain.handle("glyph:flush-logs", () => fileLogger.flush().then(() => fileLogger.getInfo()));

  return logMain(
    "application",
    "APPLICATION_SESSION_STARTED",
    "Glyph Studio logging session started.",
    {
      application: {
        name: app.getName(),
        version: app.getVersion(),
        packaged: app.isPackaged,
        appPath: app.getAppPath(),
        userDataPath: app.getPath("userData"),
        logsDirectory
      },
      runtime: {
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        node: process.versions.node,
        v8: process.versions.v8
      },
      operatingSystem: {
        platform: process.platform,
        release: os.release(),
        architecture: process.arch,
        hostname: os.hostname(),
        locale: app.getLocale(),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone
      },
      process: {
        pid: process.pid,
        arguments: process.argv
      }
    }
  );
}

function describeWindow(mainWindow) {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  return {
    id: mainWindow.id,
    bounds: mainWindow.getBounds(),
    contentBounds: mainWindow.getContentBounds(),
    maximized: mainWindow.isMaximized(),
    minimized: mainWindow.isMinimized(),
    fullScreen: mainWindow.isFullScreen(),
    focused: mainWindow.isFocused(),
    visible: mainWindow.isVisible(),
    opacity: mainWindow.getOpacity(),
    backgroundThrottling: mainWindow.webContents.backgroundThrottling
  };
}

function createMainWindow() {
  const devServerUrl = getDevServerUrl();
  const createdAt = performance.now();
  const windowsTitleBar = process.platform === "win32";
  const prepareInvisibleMaximizedWindow = windowsTitleBar || process.platform === "darwin";
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    ...(prepareInvisibleMaximizedWindow ? { opacity: 0 } : {}),
    ...(windowsTitleBar ? { titleBarStyle: "hidden" } : {}),
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#121318" : "#e5e7eb",
    icon: getWindowIconPath(),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      ...(windowsTitleBar ? { additionalArguments: ["--glyph-window-chrome"] } : {}),
      devTools: !app.isPackaged,
      // A transparent maximized window is occluded on Windows. Its initial
      // localized layout must still receive animation frames before revealing
      // it; normal background throttling is restored by presentWindow below.
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  let nativeReady = false;
  let rendererReady = false;
  let presented = false;
  let startupDetails = null;
  const elapsed = () => Math.round((performance.now() - createdAt) * 100) / 100;
  const presentWindow = (reason, force = false) => {
    if (presented || mainWindow.isDestroyed() || (!force && (!nativeReady || !rendererReady))) return;
    presented = true;
    clearTimeout(startupTimer);
    if (!prepareInvisibleMaximizedWindow) mainWindow.maximize();
    if (startupDetails?.theme === "light" || startupDetails?.theme === "dark") {
      mainWindow.setBackgroundColor(startupDetails.theme === "dark" ? "#121318" : "#e5e7eb");
    }
    if (prepareInvisibleMaximizedWindow) mainWindow.setOpacity(1);
    mainWindow.show();
    mainWindow.webContents.setBackgroundThrottling(true);
    logMain("application", "MAIN_WINDOW_PRESENTED", "Initialized main window was presented.", {
      ...describeWindow(mainWindow),
      startupElapsedMs: elapsed(),
      reason,
      rendererStatus: startupDetails?.status ?? null,
      language: startupDetails?.language ?? null,
      theme: startupDetails?.theme ?? null
    });
  };
  const startupTimer = setTimeout(() => {
    logMain("errors", "STARTUP_READY_TIMEOUT", "Renderer startup did not finish before the fallback deadline.", {
      startupElapsedMs: elapsed(), nativeReady, rendererReady
    }, "ERROR");
    presentWindow("startup-timeout", true);
  }, STARTUP_READY_TIMEOUT_MS);
  startupTimer.unref();
  const isMainWindowMessage = event => event.sender === mainWindow.webContents &&
    event.senderFrame === mainWindow.webContents.mainFrame &&
    isAllowedNavigation(event.senderFrame?.url || event.sender.getURL(), devServerUrl);
  const publishMaximized = () => {
    mainWindow.webContents.send("glyph:window-maximized", mainWindow.isMaximized());
  };
  const onWindowCommand = (event, action) => {
    if (!isMainWindowMessage(event)) return;
    switch (action) {
      case "get-maximized": publishMaximized(); break;
      case "minimize":
        if (mainWindow.isMinimizable()) mainWindow.minimize();
        break;
      case "toggle-maximized":
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        else if (mainWindow.isMaximizable()) mainWindow.maximize();
        break;
      case "close":
        if (mainWindow.isClosable()) mainWindow.close();
        break;
    }
  };
  const onStartupReady = (event, details) => {
    if (!isMainWindowMessage(event) || rendererReady) return;
    if (details?.status !== "ready" && details?.status !== "error") return;
    rendererReady = true;
    startupDetails = {
      status: details.status,
      language: details.language === "ru" || details.language === "en" ? details.language : null,
      theme: details.theme === "light" || details.theme === "dark" ? details.theme : null
    };
    logMain("application", "RENDERER_UI_READY", "Renderer finished its localized first layout.", {
      ...startupDetails, startupElapsedMs: elapsed()
    });
    presentWindow(details.status === "error" ? "renderer-error" : "renderer-ready");
  };
  ipcMain.on("glyph:startup-ready", onStartupReady);
  if (windowsTitleBar) ipcMain.on("glyph:window-command", onWindowCommand);
  mainWindow.once("closed", () => {
    clearTimeout(startupTimer);
    ipcMain.removeListener("glyph:startup-ready", onStartupReady);
    if (windowsTitleBar) ipcMain.removeListener("glyph:window-command", onWindowCommand);
  });

  mainWindow.once("ready-to-show", () => {
    nativeReady = true;
    logMain("application", "MAIN_WINDOW_READY", "Native renderer produced its first frame.", {
      ...describeWindow(mainWindow), startupElapsedMs: elapsed()
    });
    presentWindow("renderer-ready");
  });

  // On Windows maximize() also shows the window. Keep it transparent while
  // preparing the final viewport, before loading or painting the React shell.
  // Its normal restore bounds remain 1280x800; only the first presentation waits
  // for the localized, fully initialized renderer instead of showing a resize.
  if (prepareInvisibleMaximizedWindow) mainWindow.maximize();

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      logMain("actions", "EXTERNAL_LINK_OPEN_REQUESTED", "User requested opening an external link.", { url });
      shell.openExternal(url).catch((error) => {
        logMain("errors", "EXTERNAL_LINK_OPEN_FAILED", "Failed to open an external link.", { url, error }, "ERROR");
      });
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isAllowedNavigation(url, devServerUrl)) return;
    event.preventDefault();
    logMain("application", "NAVIGATION_BLOCKED", "Navigation outside the application was blocked.", { url }, "WARN");
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch((error) => {
        logMain("errors", "EXTERNAL_NAVIGATION_OPEN_FAILED", "Failed to open blocked navigation externally.", { url, error }, "ERROR");
      });
    }
  });

  mainWindow.webContents.on("did-finish-load", () => {
    logMain("application", "RENDERER_LOADED", "Renderer finished loading.", {
      windowId: mainWindow.id,
      url: mainWindow.webContents.getURL()
    });
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    logMain("errors", "RENDERER_LOAD_FAILED", "Renderer failed to load.", {
      errorCode,
      errorDescription,
      validatedURL,
      isMainFrame
    }, "ERROR");
    if (isMainFrame && errorCode !== -3) presentWindow("load-failed", true);
  });

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    logMain("errors", "RENDER_PROCESS_GONE", "Renderer process terminated unexpectedly.", details, "FATAL");
    presentWindow("renderer-process-gone", true);
  });

  mainWindow.on("unresponsive", () => {
    logMain("errors", "MAIN_WINDOW_UNRESPONSIVE", "Main window became unresponsive.", describeWindow(mainWindow), "ERROR");
  });

  mainWindow.on("responsive", () => {
    logMain("application", "MAIN_WINDOW_RESPONSIVE", "Main window became responsive again.", describeWindow(mainWindow), "WARN");
  });

  mainWindow.on("focus", () => {
    logMain("application", "MAIN_WINDOW_FOCUSED", "Main window received focus.", describeWindow(mainWindow), "DEBUG");
  });

  mainWindow.on("blur", () => {
    logMain("application", "MAIN_WINDOW_BLURRED", "Main window lost focus.", describeWindow(mainWindow), "DEBUG");
  });

  mainWindow.on("maximize", () => {
    logMain("state", "WINDOW_STATE_CHANGED", "Main window was maximized.", describeWindow(mainWindow));
  });

  mainWindow.on("unmaximize", () => {
    logMain("state", "WINDOW_STATE_CHANGED", "Main window left maximized state.", describeWindow(mainWindow));
  });

  if (windowsTitleBar) {
    mainWindow.on("maximize", publishMaximized);
    mainWindow.on("unmaximize", publishMaximized);
    mainWindow.on("restore", publishMaximized);
  }

  let boundsLogTimer = null;
  const scheduleBoundsLog = () => {
    if (boundsLogTimer) clearTimeout(boundsLogTimer);
    boundsLogTimer = setTimeout(() => {
      boundsLogTimer = null;
      logMain("state", "WINDOW_BOUNDS_CHANGED", "Main window position or size changed.", describeWindow(mainWindow), "DEBUG");
    }, 500);
  };
  mainWindow.on("move", scheduleBoundsLog);
  mainWindow.on("resize", scheduleBoundsLog);
  mainWindow.on("close", () => {
    if (boundsLogTimer) clearTimeout(boundsLogTimer);
    logMain("application", "MAIN_WINDOW_CLOSING", "Main window is closing.", describeWindow(mainWindow));
  });

  logMain("application", "MAIN_WINDOW_CREATED", "Main application window was created.", {
    ...describeWindow(mainWindow),
    developmentServer: devServerUrl || null
  });

  if (devServerUrl) {
    mainWindow.loadURL(devServerUrl);
  } else {
    mainWindow.loadURL(`${APP_PROTOCOL}://${APP_HOST}/index.html`);
  }
}

process.on("uncaughtExceptionMonitor", (error, origin) => {
  logMain("errors", "MAIN_PROCESS_UNCAUGHT_EXCEPTION", "An uncaught exception reached the main process.", {
    origin,
    error
  }, "FATAL");
});

process.on("unhandledRejection", (reason) => {
  logMain("errors", "MAIN_PROCESS_UNHANDLED_REJECTION", "An unhandled promise rejection occurred in the main process.", {
    reason
  }, "ERROR");
});

app.whenReady().then(() => {
  // The logger is installed synchronously; its queued disk write can overlap
  // creation/loading of the window instead of delaying the first usable frame.
  initializeFileLogging();
  ipcMain.on("glyph:get-system-tick-count", (event) => {
    const sourceUrl = event.senderFrame?.url || event.sender.getURL();
    event.returnValue = isAllowedNavigation(sourceUrl, getDevServerUrl())
      ? Math.floor(os.uptime() * 1000) >>> 0
      : null;
  });
  const rustEnabled = process.env.GLYPH_RUST_CORE === '1' || (!getDevServerUrl() && fs.existsSync(path.join(getDistDir(), 'native', 'rust-mode.json')));
  const rustOptions = {
    executable: app.isPackaged
      ? path.join(process.resourcesPath, 'native', process.platform === 'win32' ? 'glyph-runtime.exe' : 'glyph-runtime')
      : path.join(__dirname, '..', 'target', 'release', process.platform === 'win32' ? 'glyph-runtime.exe' : 'glyph-runtime'),
    versionsDirectory: path.join(app.getPath('userData'), 'template-versions'),
    expectedSha256: rustEnabled && app.isPackaged
      ? JSON.parse(fs.readFileSync(path.join(getDistDir(), 'native/build-info.json'), 'utf8')).binarySha256
      : undefined,
  };
  const rustRuntime = rustEnabled ? require('./rust-runtime.cjs').createLazyRustRuntime(rustOptions) : null;
  const printerWebService = rustRuntime
    ? require('./rust-web-monitor.cjs').createRustWebMonitorService({ ...rustOptions, webFetch: (url, options) => net.fetch(url, options) })
    : require('./printer.cjs').createPrinterService({ webFetch: (url, options) => net.fetch(url, options) });
  const nativeFonts = rustEnabled && process.platform === 'win32'
    ? require('./rust-runtime.cjs').createRustFontService(rustOptions) : null;
  const fontCatalog = nativeFonts || require('./fonts.cjs').createFontCatalogService();
  const fontRenderer = nativeFonts || require('./fonts.cjs').createFontRendererService();
  const printerService = rustRuntime ? Object.fromEntries(
    ['listJobs', 'downloadJob', 'uploadJob', 'deleteJob', 'readConfiguration', 'applyChanges']
      .map(method => [method, request => rustRuntime.call('printer.' + method, request)])
      .concat([
        ['checkWebMonitor', request => printerWebService.checkWebMonitor(request)],
        ['dispose', () => { printerWebService.dispose(); rustRuntime.dispose(); }],
      ])
  ) : printerWebService;
  const trustedPrinterRequest = (event) => {
    if (event.senderFrame !== event.sender.mainFrame) return false;
    try {
      const source = new URL(event.senderFrame.url);
      const devUrl = getDevServerUrl();
      return (source.protocol === `${APP_PROTOCOL}:` && source.host === APP_HOST) ||
        Boolean(devUrl && source.origin === new URL(devUrl).origin);
    } catch { return false; }
  };
  const versions = rustRuntime ? Object.fromEntries(
    ['list', 'get', 'save', 'rename', 'remove'].map(method => [method, request => rustRuntime.call('versions.' + method, request)]),
  ) : require('./template-versions.cjs').createTemplateVersionStore(path.join(app.getPath('userData'), 'template-versions'));
  for (const method of ['list', 'get', 'save', 'rename', 'remove']) {
    ipcMain.handle('glyph:versions-' + method, (event, request) => {
      if (!trustedPrinterRequest(event)) throw new Error('Untrusted version request.');
      return versions[method](request);
    });
  }
  const templateLibraries = new WeakMap();
  for (const method of ['choose', 'read', 'preview', 'finalize', 'save']) {
    ipcMain.handle('glyph:library-' + method, (event, request) => {
      if (!trustedPrinterRequest(event)) throw new Error('Untrusted library request.');
      const sender = event.sender;
      let library = templateLibraries.get(sender);
      if (!library) {
        const pickFolder = async () => {
          const owner = BrowserWindow.fromWebContents(sender);
          if (!owner) throw new Error('LIBRARY_FOLDER');
          const result = await dialog.showOpenDialog(owner, { properties: ['openDirectory'] });
          return result.canceled ? undefined : result.filePaths[0];
        };
        library = rustRuntime
          ? require('./rust-runtime.cjs').createRustTemplateLibrary(rustRuntime, pickFolder)
          : require('./template-library.cjs').createTemplateLibrary(pickFolder);
        if (rustRuntime) sender.once('destroyed', () => library.dispose());
        templateLibraries.set(sender, library);
      }
      return library[method](request);
    });
  }
  for (const [channel, method] of [
    ["glyph:printer-list-jobs", "listJobs"],
    ["glyph:printer-download-job", "downloadJob"],
    ["glyph:printer-upload-job", "uploadJob"],
    ["glyph:printer-delete-job", "deleteJob"],
  ]) ipcMain.handle(channel, async (event, request) => {
    if (!trustedPrinterRequest(event)) throw new Error("Untrusted printer request.");
    const result = await printerService[method](request);
    logMain("actions", "PRINTER_JOB_" + method.toUpperCase(), "Printer template operation finished.", {
      host: request.host, port: request.port, name: result.name, verified: result.verified, conflict: result.conflict,
      count: result.jobs?.length,
    });
    return result;
  });
  ipcMain.handle("glyph:printer-check-web-monitor", async (event, request) => {
    if (!trustedPrinterRequest(event)) throw new Error("Untrusted printer request.");
    return printerService.checkWebMonitor(request);
  });
  ipcMain.handle("glyph:printer-read-configuration", async (event, request) => {
    if (!trustedPrinterRequest(event)) throw new Error("Untrusted printer request.");
    const result = await printerService.readConfiguration(request);
    logMain("actions", "PRINTER_CONFIGURATION_READ", "Printer configuration was loaded.", { host: request.host, port: request.port });
    return result;
  });
  ipcMain.handle("glyph:printer-apply-changes", async (event, request) => {
    if (!trustedPrinterRequest(event)) throw new Error("Untrusted printer request.");
    const result = await printerService.applyChanges(request);
    logMain("actions", "PRINTER_PARAMETERS_APPLIED", "Printer parameter changes were verified by readback.", { host: request.host, port: request.port, count: result.applied });
    return result;
  });
  ipcMain.handle("glyph:list-fonts", (event) => {
    const sourceUrl = event.senderFrame?.url || event.sender.getURL();
    if (!isAllowedNavigation(sourceUrl, getDevServerUrl())) throw new Error("Untrusted font catalog request.");
    return fontCatalog.list();
  });
  ipcMain.handle('glyph:read-graphic', (event, request) => {
    const sourceUrl = event.senderFrame?.url || event.sender.getURL();
    if (!isAllowedNavigation(sourceUrl, getDevServerUrl())) throw new Error('Untrusted image request.');
    return require('./graphics.cjs').readGraphic(request);
  });
  ipcMain.handle("glyph:render-font", (event, request) => {
    const sourceUrl = event.senderFrame?.url || event.sender.getURL();
    if (!isAllowedNavigation(sourceUrl, getDevServerUrl())) throw new Error("Untrusted font rendering request.");
    return fontRenderer.render(request);
  });
  app.on("will-quit", () => fontRenderer.dispose());
  app.on("will-quit", () => printerService.dispose());
  registerAppProtocol();
  createMainWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", (event) => {
  if (!fileLogger || quitAfterLogFlush) return;
  event.preventDefault();
  if (logFlushInProgress) return;
  logFlushInProgress = true;
  logMain("application", "APPLICATION_SESSION_ENDING", "Application is shutting down.", {
    openWindowCount: BrowserWindow.getAllWindows().length,
    processUptimeSeconds: Number(process.uptime().toFixed(3))
  }).finally(() => fileLogger.flush()).finally(() => {
    quitAfterLogFlush = true;
    app.quit();
  });
});

app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
});
