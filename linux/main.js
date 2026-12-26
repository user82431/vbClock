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
  ipcMain,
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

const cliArgs = process.argv.slice(1);
const smokeTest = cliArgs.includes('--smoke-test');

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
let currentState = { theme: 'light', accent: '#0067c0' };
let smokeFinished = false;
let smokeTimer = null;
let appRoot = null;
let iconPath = null;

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
        } catch (err) { bridgeOk = false; updaterBridge = false; }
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
    mainWindow.show();
  });

  mainWindow.on('close', saveWindowState);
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
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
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

  app.on('window-all-closed', () => {
    app.quit();
  });
}
