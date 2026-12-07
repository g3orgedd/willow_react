const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');

function startup() {
  const calls = [];
  const timers = [];
  const logs = [];
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  class Window extends EventEmitter {
    constructor(options) {
      super();
      this.id = 1;
      this.options = options;
      this.opacity = options.opacity ?? 1;
      this.visible = options.show ?? true;
      this.maximized = false;
      this.minimized = false;
      this.destroyed = false;
      this.webContents = new EventEmitter();
      this.webContents.backgroundThrottling = options.webPreferences.backgroundThrottling;
      this.webContents.setBackgroundThrottling = value => {
        this.webContents.backgroundThrottling = value;
        calls.push('backgroundThrottling:' + value);
      };
      this.webContents.mainFrame = { url: 'glyph://app/index.html' };
      this.webContents.setWindowOpenHandler = () => {};
      this.webContents.getURL = () => this.webContents.mainFrame.url;
      this.messages = [];
      this.webContents.send = (...args) => this.messages.push(args);
      calls.push('construct');
      Window.current = this;
    }
    maximize() { this.maximized = true; this.visible = true; calls.push('maximize'); this.emit('maximize'); }
    unmaximize() { this.maximized = false; calls.push('unmaximize'); this.emit('unmaximize'); }
    minimize() { this.minimized = true; calls.push('minimize'); }
    close() { calls.push('close'); this.emit('close'); this.emit('closed'); }
    show() { this.visible = true; calls.push('show'); }
    setOpacity(value) { this.opacity = value; calls.push('opacity:' + value); }
    getOpacity() { return this.opacity; }
    setBackgroundColor(value) { this.backgroundColor = value; }
    loadURL(url) { this.webContents.mainFrame.url = url; calls.push('load'); }
    isDestroyed() { return this.destroyed; }
    isMaximized() { return this.maximized; }
    isMaximizable() { return true; }
    isMinimized() { return this.minimized; }
    isMinimizable() { return true; }
    isClosable() { return true; }
    isFullScreen() { return false; }
    isFocused() { return this.visible && this.opacity === 1; }
    isVisible() { return this.visible; }
    getBounds() { return { x: 0, y: 0, width: this.maximized ? 1920 : 1280, height: this.maximized ? 1040 : 800 }; }
    getContentBounds() { return this.getBounds(); }
  }
  const app = new EventEmitter();
  app.whenReady = () => ({ then() {} });
  const electron = {
    app, BrowserWindow: Window, ipcMain, nativeTheme: { shouldUseDarkColors: false },
    protocol: { registerSchemesAsPrivileged() {} }, net: {}, shell: {}
  };
  const context = {
    require(name) {
      if (name === 'electron') return electron;
      if (name === './logger.cjs') return {};
      if (name === './fonts.cjs') return {};
      return require(name);
    },
    __dirname: path.resolve(__dirname, '../electron'),
    process: { platform: 'win32', argv: [], env: {}, on() {} },
    console, performance: { now: () => 100 },
    setTimeout(callback, delay) { const timer = { callback, delay, unref() {}, cleared: false }; timers.push(timer); return timer; },
    clearTimeout(timer) { if (timer) timer.cleared = true; },
    startupLogs: logs
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../electron/main.cjs'), 'utf8'), context);
  vm.runInContext('logMain = (...args) => { startupLogs.push(args); return Promise.resolve(); }; createMainWindow();', context);
  const window = Window.current;
  const trustedEvent = { sender: window.webContents, senderFrame: window.webContents.mainFrame };
  const signal = (details = { status: 'ready', language: 'ru', theme: 'light' }, event = trustedEvent) =>
    ipcMain.emit('glyph:startup-ready', event, details);
  return { window, calls, timers, logs, ipcMain, signal, trustedEvent };
}

test('desktop prepares the final viewport invisibly before loading and presents only localized UI', () => {
  const app = startup();
  assert.deepEqual(app.calls, ['construct', 'maximize', 'load']);
  assert.equal(app.window.opacity, 0);
  assert.equal(app.window.webContents.backgroundThrottling, false,
    'the occluded initial window must still render the layout and send its ready IPC');
  assert.equal(app.window.options.width, 1280, 'restoring the window retains its ordinary dimensions');
  assert.equal(app.window.options.height, 800);
  app.window.emit('ready-to-show');
  assert.equal(app.window.opacity, 0, 'a first native frame alone cannot expose the English shell');
  assert.ok(!app.calls.includes('show'));
  app.signal({ status: 'ready', language: 'ru', theme: 'dark' });
  assert.equal(app.window.opacity, 1);
  assert.equal(app.window.backgroundColor, '#121318');
  assert.equal(app.calls.filter(call => call === 'show').length, 1);
  assert.deepEqual(app.calls.slice(-3), ['opacity:1', 'show', 'backgroundThrottling:true']);
  assert.equal(app.window.webContents.backgroundThrottling, true,
    'minimized/background windows must resume normal CPU-saving behavior after first presentation');
  const presented = app.logs.find(row => row[1] === 'MAIN_WINDOW_PRESENTED')[3];
  assert.equal(presented.language, 'ru');
  assert.equal(presented.opacity, 1);
  assert.equal(presented.maximized, true);
  assert.equal(presented.backgroundThrottling, true);
  assert.equal(app.timers[0].cleared, true);
});

test('renderer-first readiness waits for a native frame and duplicate messages never present twice', () => {
  const app = startup();
  app.signal();
  assert.equal(app.window.opacity, 0);
  app.window.emit('ready-to-show');
  app.signal({ status: 'error', language: 'en', theme: 'dark' });
  assert.equal(app.calls.filter(call => call === 'show').length, 1);
  assert.equal(app.window.backgroundColor, '#e5e7eb');
});

test('startup IPC ignores foreign windows, subframes, untrusted URLs and invalid states', () => {
  const app = startup();
  app.window.emit('ready-to-show');
  app.signal(undefined, { sender: {}, senderFrame: app.window.webContents.mainFrame });
  app.signal(undefined, { sender: app.window.webContents, senderFrame: { url: 'glyph://app/index.html' } });
  app.signal({ status: 'other' });
  app.window.webContents.mainFrame.url = 'https://untrusted.example/';
  app.signal();
  assert.equal(app.window.opacity, 0);
  app.window.webContents.mainFrame.url = 'glyph://app/index.html';
  app.signal();
  assert.equal(app.window.opacity, 1);
  assert.equal(app.window.webContents.backgroundThrottling, true);
});

test('Windows title bar responds to trusted commands and follows native maximization', () => {
  const { window, calls, ipcMain, trustedEvent } = startup();
  const command = (action, event = trustedEvent) => ipcMain.emit('glyph:window-command', event, action);
  assert.equal(window.options.titleBarStyle, 'hidden');
  assert.equal(window.options.titleBarOverlay, undefined);
  assert.equal(window.options.webPreferences.additionalArguments[0], '--glyph-window-chrome');
  command('close', { ...trustedEvent, senderFrame: {} });
  command('minimize', { ...trustedEvent, sender: {} });
  window.webContents.mainFrame.url = 'https://untrusted.example/';
  command('minimize');
  window.webContents.mainFrame.url = 'glyph://app/index.html';
  command('unknown');
  assert.deepEqual(calls, ['construct', 'maximize', 'load']);
  command('get-maximized');
  assert.deepEqual(window.messages.at(-1), ['glyph:window-maximized', true]);
  command('toggle-maximized');
  assert.equal(window.isMaximized(), false);
  assert.deepEqual(window.messages.at(-1), ['glyph:window-maximized', false]);
  window.maximize();
  assert.deepEqual(window.messages.at(-1), ['glyph:window-maximized', true]);
  command('minimize');
  assert.equal(window.isMinimized(), true);
  command('close');
  assert.equal(calls.at(-1), 'close');
  assert.equal(ipcMain.listenerCount('glyph:window-command'), 0);
});

test('a committed localized startup error can be presented instead of remaining invisible', () => {
  const app = startup();
  app.window.emit('ready-to-show');
  app.signal({ status: 'error', language: 'ru', theme: 'light' });
  assert.equal(app.window.opacity, 1);
  assert.equal(app.window.webContents.backgroundThrottling, true);
  assert.equal(app.logs.find(row => row[1] === 'MAIN_WINDOW_PRESENTED')[3].reason, 'renderer-error');
});

test('startup deadline and load failure surface the window; aborted/subframe loads do not', () => {
  const timeout = startup();
  assert.equal(timeout.timers[0].delay, 15000);
  timeout.timers[0].callback();
  timeout.window.emit('ready-to-show');
  timeout.signal();
  assert.equal(timeout.calls.filter(call => call === 'show').length, 1);
  assert.equal(timeout.window.opacity, 1);
  assert.equal(timeout.window.webContents.backgroundThrottling, true);
  assert.ok(timeout.logs.some(row => row[1] === 'STARTUP_READY_TIMEOUT'));

  const failed = startup();
  failed.window.webContents.emit('did-fail-load', {}, -3, 'aborted', 'glyph://app/index.html', true);
  failed.window.webContents.emit('did-fail-load', {}, -6, 'subframe', 'glyph://app/frame.html', false);
  assert.equal(failed.window.opacity, 0);
  failed.window.webContents.emit('did-fail-load', {}, -6, 'not found', 'glyph://app/index.html', true);
  assert.equal(failed.window.opacity, 1);
  assert.equal(failed.window.webContents.backgroundThrottling, true);
  assert.equal(failed.logs.find(row => row[1] === 'MAIN_WINDOW_PRESENTED')[3].reason, 'load-failed');
});

test('renderer loss surfaces startup and window closure releases its timer and IPC listener', () => {
  const crashed = startup();
  crashed.window.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
  assert.equal(crashed.window.opacity, 1);
  assert.equal(crashed.window.webContents.backgroundThrottling, true);
  const closed = startup();
  closed.window.destroyed = true;
  closed.window.emit('closed');
  assert.equal(closed.timers[0].cleared, true);
  assert.equal(closed.ipcMain.listenerCount('glyph:startup-ready'), 0);
  closed.signal();
  assert.ok(!closed.calls.includes('show'));
});

function runPreload(argv = []) {
  const exposed = {};
  const sent = [];
  const ipcRenderer = new EventEmitter();
  ipcRenderer.send = (...args) => sent.push(args);
  const context = {
    require(name) {
      assert.equal(name, 'electron');
      return {
        contextBridge: { exposeInMainWorld(name, value) { exposed[name] = value; } },
        ipcRenderer
      };
    },
    process: { argv }
  };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../electron/preload.cjs'), 'utf8'), context);
  return { exposed, sent, ipcRenderer };
}

test('preload startup bridge sends one small, validated payload without exposing IPC', () => {
  const { exposed, sent } = runPreload();
  exposed.glyphStartup.ready(null);
  exposed.glyphStartup.ready({ status: 'unsupported' });
  assert.equal(sent.length, 0);
  exposed.glyphStartup.ready({ status: 'ready', language: 'ru', theme: 'dark', arbitrary: 'ignored' });
  exposed.glyphStartup.ready({ status: 'error' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'glyph:startup-ready');
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0][1])), { status: 'ready', language: 'ru', theme: 'dark' });
  assert.deepEqual(Object.keys(exposed.glyphStartup), ['ready']);
  assert.equal(exposed.glyphWindowChrome, undefined);
});

test('preload window controls expose only the three actions and a detachable state subscription', () => {
  const { exposed, sent, ipcRenderer } = runPreload(['--glyph-window-chrome']);
  const chrome = exposed.glyphWindowChrome;
  const states = [];
  const unsubscribe = chrome.onMaximizedChange(state => states.push(state));
  ipcRenderer.emit('glyph:window-maximized', {}, true);
  unsubscribe();
  ipcRenderer.emit('glyph:window-maximized', {}, false);
  assert.deepEqual(states, [true]);
  chrome.minimize();
  chrome.toggleMaximized();
  chrome.close();
  assert.deepEqual(sent, ['get-maximized', 'minimize', 'toggle-maximized', 'close'].map(action => ['glyph:window-command', action]));
});
