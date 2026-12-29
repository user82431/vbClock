/* vbClock — Linux desktop shell (Electron). Shares app/ with the Windows shell. */

'use strict';

const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const {
  app,
  BrowserWindow,
  dialog,
  Menu,
  Tray,
  ipcMain,
  nativeImage,
  protocol,
  screen,
  session,
  shell,
} = require('electron');
const {
  APP_INDEX_URL,
  CONTENT_SECURITY_POLICY,
  clampWindowBounds,
  getContentType,
  isSafeExternalUrl,
  isTrustedAppUrl,
  isWindowVisibleOnDisplays,
  resolveAppPath,
} = require('./lib/security');
const {
  describeUpdateError,
  evaluateRelease,
  fetchLatestRelease,
} = require('./lib/updater');

const APP_NAME = 'vbClock';
const APP_USER_MODEL_ID = 'com.user82431.vbclock';
const DEFAULT_WINDOW = { width: 1040, height: 760, minWidth: 760, minHeight: 560 };
const LIGHT_BACKGROUND = '#f3f3f3';
const DARK_BACKGROUND = '#1b1b1b';
const WAKE_POLL_MS = 15000;

const cliArgs = process.argv.slice(1);
const smokeTest = cliArgs.includes('--smoke-test');
const startInBackground = !smokeTest && cliArgs.some((a) => a === '--background' || a === '--autostart');

function getArgValue(prefix) {
  const match = cliArgs.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length).replace(/^"|"$/g, '') : '';
}

const userDataOverride = getArgValue('--user-data-dir=');
const smokeReportFile = getArgValue('--smoke-report=');

app.setName(APP_NAME);
if (process.platform === 'win32' && typeof app.setAppUserModelId === 'function') {
  app.setAppUserModelId(APP_USER_MODEL_ID);
}

// Keep settings, WebView/Chromium data and the Linux configuration in one
// consistent per-user directory: ~/.config/vbClock (Linux) / %APPDATA%\vbClock.
const userDataDir = path.resolve(userDataOverride || path.join(app.getPath('appData'), APP_NAME));
fs.mkdirSync(userDataDir, { recursive: true });
app.setPath('userData', userDataDir);

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: false,
      corsEnabled: false,
      stream: true,
      codeCache: true,
    },
  },
]);

let mainWindow = null;
let tray = null;
let currentState = { theme: 'light', accent: '#0067c0' };
let smokeFinished = false;
let smokeTimer = null;
let appRoot = null;
let iconPath = null;
let allowQuit = false;
let runInBackground = true;
let nextWakeAt = 0;
let wakeTimer = null;

const updatesDisabled = smokeTest || cliArgs.includes('--no-update');
let updateBusy = false;
let pendingUpdate = null;
let updateStatus = {
  type: 'vbclock:update-status',
  state: 'idle',
  message: 'Check for updates to see if a newer version is available.',
  currentVersion: '',
  latestVersion: null,
  canInstall: false,
  installLabel: '',
  progress: null,
  releaseUrl: '',
  auto: false,
};

function getWindowStateFile() {
  return path.join(userDataDir, 'window-state.json');
}

function loadSavedState() {
  try {
    const parsed = JSON.parse(fs.readFileSync(getWindowStateFile(), 'utf8'));
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed;
  } catch {
    return {};
  }
}

function resolveWindowOptions(saved) {
  const bounds = clampWindowBounds(saved, DEFAULT_WINDOW);
  const displays = screen.getAllDisplays();
  const options = {
    width: bounds.width,
    height: bounds.height,
    maximized: bounds.maximized,
  };

  if (bounds.x !== null && bounds.y !== null && isWindowVisibleOnDisplays(bounds, displays)) {
    options.x = bounds.x;
    options.y = bounds.y;
  } else {
    options.center = true;
  }
  return options;
}

function saveWindowState() {
  if (smokeTest || !mainWindow || mainWindow.isDestroyed()) return;
  try {
    const bounds = mainWindow.getNormalBounds();
    const state = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      maximized: mainWindow.isMaximized(),
      theme: currentState.theme,
      accent: currentState.accent,
    };
    fs.writeFileSync(getWindowStateFile(), JSON.stringify(state, null, 2));
  } catch {
    /* window state is best-effort */
  }
}

function writeSmokeReport(payload) {
  if (!smokeReportFile) return;
  try {
    fs.mkdirSync(path.dirname(smokeReportFile), { recursive: true });
    fs.writeFileSync(smokeReportFile, JSON.stringify(payload));
  } catch {
    /* the exit code remains authoritative */
  }
}

function showStartupError(message) {
  try {
    dialog.showErrorBox('vbClock could not start', message);
  } catch {
    /* fall through to exit */
  }
  app.exit(1);
}

function finishSmoke(ok, details) {
  if (smokeFinished) return;
  smokeFinished = true;
  if (smokeTimer) clearTimeout(smokeTimer);
  const report = ok ? { ok: true, details } : { ok: false, error: String(details) };
  writeSmokeReport(report);
  const summary = ok ? 'VBCLOCK_SMOKE_OK' : `VBCLOCK_SMOKE_FAILED: ${report.error}`;
  try {
    process.stdout.write(`${summary}\n`);
  } catch {
    /* stdout may not be attached */
  }
  app.exit(ok ? 0 : 1);
}

async function runSmokeTest() {
  try {
    const result = await mainWindow.webContents.executeJavaScript(
      `(function () {
        var storeOk = false;
        try {
          localStorage.setItem('vbclock.smoke', '1');
          storeOk = localStorage.getItem('vbclock.smoke') === '1';
          localStorage.removeItem('vbclock.smoke');
        } catch (err) { storeOk = false; }
        var bridge = window.vbClock;
        var bridgeOk = false;
        var updaterBridge = false;
        var desktopBridge = false;
        try {
          if (bridge && typeof bridge.setState === 'function') {
            bridge.setState({ theme: 'dark', accent: '#2563eb' });
            bridge.setState({ theme: 'light', accent: '#0067c0' });
            bridgeOk = true;
          }
          updaterBridge = !!(bridge && bridge.updater &&
            typeof bridge.updater.check === 'function' &&
            typeof bridge.updater.install === 'function' &&
            typeof bridge.updater.onStatus === 'function');
          desktopBridge = !!(bridge && bridge.desktop &&
            typeof bridge.desktop.ring === 'function' &&
            typeof bridge.desktop.schedule === 'function' &&
            typeof bridge.desktop.onWake === 'function');
        } catch (err) { bridgeOk = false; updaterBridge = false; desktopBridge = false; }
        return {
          title: document.title,
          pageTitle: (document.querySelector('#pageTitle') || {}).textContent || '',
          railButtons: document.querySelectorAll('.rail-btn[data-view]').length,
          clock: !!document.querySelector('#analogClock'),
          clockSvgRendered: document.querySelectorAll('#tickLayer line').length === 60,
          settingsRows: document.querySelectorAll('#settingsRoot .setting-row').length,
          storage: storeOk,
          bridge: bridgeOk,
          updaterBridge: updaterBridge,
          desktopBridge: desktopBridge,
          origin: window.location.origin,
          protocol: window.location.protocol,
          nodeExposed: typeof window.require !== 'undefined' || typeof window.process !== 'undefined'
        };
      })()`,
      true,
    );

    const ok = result &&
      result.title === APP_NAME &&
      result.pageTitle === 'Clock' &&
      result.railButtons === 4 &&
      result.clock === true &&
      result.clockSvgRendered === true &&
      result.settingsRows > 0 &&
      result.storage === true &&
      result.bridge === true &&
      result.updaterBridge === true &&
      result.desktopBridge === true &&
      result.origin === 'app://vbclock' &&
      result.protocol === 'app:' &&
      result.nodeExposed === false;

    finishSmoke(Boolean(ok), result);
  } catch (error) {
    finishSmoke(false, error && error.message ? error.message : String(error));
  }
}

function registerAppProtocol() {
  protocol.handle('app', async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', {
        status: 405,
        headers: { 'content-type': 'text/plain; charset=utf-8', allow: 'GET, HEAD' },
      });
    }

    const filePath = resolveAppPath(appRoot, request.url);
    if (!filePath) {
      return new Response('Forbidden', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }

    try {
      const data = await fsp.readFile(filePath);
      return new Response(request.method === 'HEAD' ? null : data, {
        status: 200,
        headers: {
          'content-type': getContentType(filePath),
          'content-security-policy': CONTENT_SECURITY_POLICY,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    } catch {
      return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
  });
}

function hardenWebContents(contents) {
  contents.on('will-navigate', (event, url) => {
    if (!isTrustedAppUrl(url)) event.preventDefault();
  });
  contents.on('will-redirect', (event, url) => {
    if (!isTrustedAppUrl(url)) event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
}

function isTrustedSender(event) {
  if (!event) return false;
  const senderUrl = event.senderFrame ? event.senderFrame.url : (event.sender ? event.sender.getURL() : '');
  return isTrustedAppUrl(senderUrl);
}

function getUpdateStatus() {
  return { ...updateStatus, currentVersion: app.getVersion() };
}

function publishUpdateStatus(patch) {
  updateStatus = {
    ...updateStatus,
    ...patch,
    type: 'vbclock:update-status',
    currentVersion: app.getVersion(),
  };
  if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
    mainWindow.webContents.send('vbclock:update-status', updateStatus);
  }
  return updateStatus;
}

async function checkForUpdates(auto) {
  if (updatesDisabled) {
    return publishUpdateStatus({
      state: 'unsupported',
      message: 'Update checks are unavailable in this build.',
      latestVersion: null,
      canInstall: false,
      installLabel: '',
      progress: null,
      releaseUrl: '',
      auto: Boolean(auto),
    });
  }
  if (updateBusy) return getUpdateStatus();

  updateBusy = true;
  publishUpdateStatus({
    state: 'checking',
    message: 'Checking for updates...',
    latestVersion: null,
    canInstall: false,
    installLabel: '',
    progress: null,
    releaseUrl: '',
    auto: Boolean(auto),
  });

  try {
    const release = await fetchLatestRelease({ currentVersion: app.getVersion() });
    const result = evaluateRelease(release, app.getVersion());
    if (result.state === 'up-to-date') {
      pendingUpdate = null;
      publishUpdateStatus({
        state: 'up-to-date',
        message: `vbClock ${result.currentVersion} is up to date.`,
        latestVersion: result.currentVersion,
        canInstall: false,
        installLabel: '',
        progress: null,
        releaseUrl: result.releaseUrl,
      });
    } else {
      pendingUpdate = result;
      publishUpdateStatus({
        state: 'available',
        message: `vbClock ${result.latestVersion} is available. You have ${result.currentVersion}.`,
        latestVersion: result.latestVersion,
        canInstall: true,
        installLabel: 'Open download page',
        progress: null,
        releaseUrl: result.releaseUrl,
      });
    }
  } catch (error) {
    publishUpdateStatus({
      state: 'error',
      message: describeUpdateError(error),
      latestVersion: null,
      canInstall: false,
      installLabel: '',
      progress: null,
      releaseUrl: '',
    });
  } finally {
    updateBusy = false;
  }
  return getUpdateStatus();
}

async function installUpdate() {
  if (updatesDisabled) {
    return publishUpdateStatus({
      state: 'unsupported',
      message: 'Update checks are unavailable in this build.',
      canInstall: false,
      installLabel: '',
    });
  }
  if (!pendingUpdate || !pendingUpdate.releaseUrl) {
    return publishUpdateStatus({
      state: 'error',
      message: 'Check for updates before installing.',
      canInstall: false,
      installLabel: '',
    });
  }
  try {
    await shell.openExternal(pendingUpdate.releaseUrl);
    return publishUpdateStatus({
      message: `Opened the download page for vbClock ${pendingUpdate.latestVersion}.`,
    });
  } catch {
    return publishUpdateStatus({
      state: 'error',
      message: 'Could not open the download page in your browser.',
      canInstall: true,
      installLabel: 'Open download page',
    });
  }
}

/* ---------- startup (Linux autostart .desktop) ---------- */

function getAutostartDir() {
  return path.join(app.getPath('home'), '.config', 'autostart');
}

function getAutostartFile() {
  return path.join(getAutostartDir(), 'vbclock.desktop');
}

function getStartupCommand() {
  if (app.isPackaged) {
    return { exec: process.execPath, args: ['--background'] };
  }
  // Dev mode: not reliable for autostart, but keep a best-effort command.
  return { exec: process.execPath, args: [path.join(__dirname, 'main.js'), '--background'] };
}

function isStartupEnabled() {
  try {
    const file = getAutostartFile();
    if (!fs.existsSync(file)) return false;
    const content = fs.readFileSync(file, 'utf8');
    return /X-vbClock-Autostart=true/i.test(content);
  } catch {
    return false;
  }
}

function setStartupEnabled(enabled) {
  try {
    const dir = getAutostartDir();
    const file = getAutostartFile();
    if (!enabled) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
      return '';
    }
    fs.mkdirSync(dir, { recursive: true });
    const cmd = getStartupCommand();
    const execLine = [cmd.exec, ...cmd.args]
      .map((part) => `"${String(part).replace(/"/g, '\\"')}"`)
      .join(' ');
    const desktop = [
      '[Desktop Entry]',
      'Type=Application',
      'Version=1.0',
      `Name=${APP_NAME}`,
      `Comment=${APP_NAME} clock, alarms and timer`,
      `Exec=${execLine}`,
      `Icon=vbclock`,
      'Terminal=false',
      'Categories=Utility;Clock;',
      'X-GNOME-Autostart-enabled=true',
      'X-vbClock-Autostart=true',
      '',
    ].join('\n');
    fs.writeFileSync(file, desktop, 'utf8');
    return '';
  } catch (error) {
    return error && error.message ? error.message : String(error);
  }
}

function getStartupStatus() {
  return { supported: true, enabled: isStartupEnabled(), error: '' };
}

function sendWake() {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  mainWindow.webContents.send('vbclock:wake');
}

/* ---------- schedule / tray / ring ---------- */

function clearWakeTimer() {
  if (wakeTimer) {
    clearTimeout(wakeTimer);
    wakeTimer = null;
  }
}

function scheduleNextWake(nextAtMs) {
  clearWakeTimer();
  nextWakeAt = Number(nextAtMs) || 0;
  if (!nextWakeAt) return;
  const delay = nextWakeAt - Date.now();
  if (delay <= 0) {
    triggerScheduledWake();
    return;
  }
  // Polling avoids long-sleep drift. Keep a max wait of 15s.
  const wait = Math.max(1000, Math.min(WAKE_POLL_MS, delay));
  wakeTimer = setTimeout(() => {
    wakeTimer = null;
    if (!nextWakeAt) return;
    if (Date.now() >= nextWakeAt - 250) {
      triggerScheduledWake();
    } else {
      scheduleNextWake(nextWakeAt);
    }
  }, wait);
}

function triggerScheduledWake() {
  const due = nextWakeAt;
  nextWakeAt = 0;
  clearWakeTimer();
  // If app was hidden in tray, show it when something is due so the ring is visible.
  showMainWindow(true);
  sendWake();
  // If renderer doesn't reschedule (e.g. suspended), keep a tiny nudge.
  if (due) {
    setTimeout(() => {
      if (!nextWakeAt) sendWake();
    }, 1500);
  }
}

function showMainWindow(fromWake) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  if (fromWake) {
    try {
      mainWindow.setAlwaysOnTop(true);
      mainWindow.setAlwaysOnTop(false);
    } catch {
      /* ignore */
    }
  }
}

function hideMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.hide();
}

function toggleMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible()) hideMainWindow();
  else showMainWindow(false);
}

function destroyTray() {
  if (tray) {
    try { tray.destroy(); } catch { /* ignore */ }
    tray = null;
  }
}

function createTray() {
  if (smokeTest || tray) return;
  try {
    const image = iconPath && fs.existsSync(iconPath)
      ? nativeImage.createFromPath(iconPath)
      : nativeImage.createEmpty();
    tray = new Tray(image);
    tray.setToolTip(APP_NAME);
    const menu = Menu.buildFromTemplate([
      { label: 'Open vbClock', click: () => showMainWindow(false) },
      { label: 'Check for updates', click: () => { showMainWindow(false); checkForUpdates(false).catch(() => {}); } },
      { type: 'separator' },
      { label: 'Exit', click: () => { allowQuit = true; app.quit(); } },
    ]);
    tray.setContextMenu(menu);
    tray.on('click', () => toggleMainWindow());
    tray.on('double-click', () => showMainWindow(false));
  } catch {
    tray = null;
  }
}

function handleRing(payload) {
  if (!payload || typeof payload !== 'object') return { ok: false };
  showMainWindow(true);
  // Linux may not support tray balloons; showing/focusing the window is the
  // reliable cross-desktop signal. Tray tooltip gives a small hint too.
  if (tray) {
    const title = String(payload.title || APP_NAME).slice(0, 80);
    try { tray.setToolTip(`${APP_NAME} — ${title}`); } catch { /* ignore */ }
  }
  return { ok: true };
}

function handleRingDismissed() {
  if (tray) {
    try { tray.setToolTip(APP_NAME); } catch { /* ignore */ }
  }
  return { ok: true };
}

function registerIpc() {
  ipcMain.on('vbclock:state', (event, payload) => {
    if (!isTrustedSender(event) || !payload || typeof payload !== 'object') return;

    if (payload.theme === 'light' || payload.theme === 'dark') {
      currentState.theme = payload.theme;
    }
    if (typeof payload.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(payload.accent)) {
      currentState.accent = payload.accent;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(currentState.theme === 'dark' ? DARK_BACKGROUND : LIGHT_BACKGROUND);
    }
  });

  ipcMain.handle('vbclock:update:get', (event) => {
    if (!isTrustedSender(event)) {
      return { ...getUpdateStatus(), state: 'error', message: 'Update request rejected.', canInstall: false, installLabel: '' };
    }
    return getUpdateStatus();
  });

  ipcMain.handle('vbclock:update:check', (event, payload) => {
    if (!isTrustedSender(event)) {
      return { ...getUpdateStatus(), state: 'error', message: 'Update request rejected.', canInstall: false, installLabel: '' };
    }
    const auto = Boolean(payload && payload.auto === true);
    return checkForUpdates(auto);
  });

  ipcMain.handle('vbclock:update:install', (event) => {
    if (!isTrustedSender(event)) {
      return { ...getUpdateStatus(), state: 'error', message: 'Update request rejected.', canInstall: false, installLabel: '' };
    }
    return installUpdate();
  });

  ipcMain.handle('vbclock:startup:get', (event) => {
    if (!isTrustedSender(event)) return { supported: false, enabled: false, error: 'Request rejected.' };
    return getStartupStatus();
  });

  ipcMain.handle('vbclock:startup:set', (event, payload) => {
    if (!isTrustedSender(event)) return { supported: false, enabled: false, error: 'Request rejected.' };
    const enabled = Boolean(payload && payload.enabled === true);
    const error = setStartupEnabled(enabled);
    const status = getStartupStatus();
    if (error) status.error = error;
    return status;
  });

  ipcMain.handle('vbclock:schedule', (event, payload) => {
    if (!isTrustedSender(event)) return { ok: false };
    const nextAt = payload && Number.isFinite(Number(payload.nextAt)) ? Number(payload.nextAt) : 0;
    scheduleNextWake(nextAt);
    return { ok: true };
  });

  ipcMain.handle('vbclock:ring', (event, payload) => {
    if (!isTrustedSender(event)) return { ok: false };
    return handleRing(payload);
  });

  ipcMain.handle('vbclock:ring-dismissed', (event) => {
    if (!isTrustedSender(event)) return { ok: false };
    return handleRingDismissed();
  });

  ipcMain.handle('vbclock:background:set', (event, payload) => {
    if (!isTrustedSender(event)) return { ok: false };
    runInBackground = !(payload && payload.enabled === false);
    return { ok: true, enabled: runInBackground };
  });
}

function createWindow() {
  const saved = loadSavedState();
  if (saved.theme === 'dark' || saved.theme === 'light') {
    currentState.theme = saved.theme;
  }
  if (typeof saved.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(saved.accent)) {
    currentState.accent = saved.accent;
  }

  const windowOptions = resolveWindowOptions(saved);
  mainWindow = new BrowserWindow({
    width: windowOptions.width,
    height: windowOptions.height,
    x: windowOptions.x,
    y: windowOptions.y,
    center: windowOptions.center === true,
    minWidth: DEFAULT_WINDOW.minWidth,
    minHeight: DEFAULT_WINDOW.minHeight,
    show: false,
    skipTaskbar: smokeTest,
    title: APP_NAME,
    icon: iconPath,
    autoHideMenuBar: true,
    backgroundColor: currentState.theme === 'dark' ? DARK_BACKGROUND : LIGHT_BACKGROUND,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false,
      devTools: !app.isPackaged && process.env.VBCLOCK_DEVTOOLS === '1',
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  mainWindow.setMenuBarVisibility(false);
  if (windowOptions.maximized) mainWindow.maximize();

  mainWindow.once('ready-to-show', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!startInBackground) {
      mainWindow.show();
    } else {
      // Keep hidden in tray, but keep the window alive for scheduled wakeups.
      mainWindow.hide();
    }
  });

  mainWindow.on('close', (event) => {
    saveWindowState();
    if (!allowQuit && !smokeTest && runInBackground) {
      event.preventDefault();
      hideMainWindow();
    }
  });

  mainWindow.on('closed', () => {
    if (smokeTest && !smokeFinished) finishSmoke(false, 'The window closed before the smoke test finished.');
    mainWindow = null;
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedUrl, isMainFrame) => {
    if (!isMainFrame) return;
    const message = `Interface failed to load (${errorCode} ${errorDescription}) from ${validatedUrl}`;
    if (smokeTest) finishSmoke(false, message);
    else showStartupError(message);
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    const message = `Renderer stopped unexpectedly (${details.reason})`;
    if (smokeTest) finishSmoke(false, message);
    else showStartupError(message);
  });

  mainWindow.webContents.once('did-finish-load', () => {
    if (smokeTest) runSmokeTest().catch((error) => finishSmoke(false, error));
  });

  mainWindow.loadURL(APP_INDEX_URL).catch((error) => {
    const message = error && error.message ? error.message : String(error);
    if (smokeTest) finishSmoke(false, message);
    else showStartupError(message);
  });
}

const hasSingleInstanceLock = smokeTest ? true : app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    showMainWindow(false);
  });

  app.on('web-contents-created', (_event, contents) => {
    hardenWebContents(contents);
  });

  app.whenReady().then(() => {
    appRoot = app.isPackaged ? path.join(process.resourcesPath, 'app') : path.join(__dirname, '..', 'app');
    iconPath = path.join(__dirname, 'icons', '512x512.png');
    Menu.setApplicationMenu(null);
    registerAppProtocol();
    registerIpc();
    createTray();

    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.on('will-download', (_event, item) => {
      item.setSaveDialogOptions({
        title: 'Save vbClock backup',
        defaultPath: path.join(app.getPath('documents'), 'vbclock-backup.json'),
      });
    });

    createWindow();
    if (smokeTest) {
      smokeTimer = setTimeout(() => finishSmoke(false, 'The interface did not load within 45 seconds.'), 45000);
    }
  }).catch((error) => {
    if (smokeTest) finishSmoke(false, error && error.message ? error.message : String(error));
    else showStartupError(`vbClock failed to start: ${error && error.message ? error.message : error}`);
  });

  app.on('before-quit', () => {
    allowQuit = true;
    saveWindowState();
    clearWakeTimer();
    destroyTray();
  });

  app.on('window-all-closed', () => {
    if (allowQuit || smokeTest) {
      app.quit();
    }
    // Otherwise keep running in tray.
  });
}
