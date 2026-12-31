/* vbClock — update status, automatic checks and install controls */

'use strict';

let updaterBridgeKind = 'none';
let updaterBridge = null;
let updaterStarted = false;
let updaterManualPending = false;
let updaterAnnouncedDownload = false;
let updaterState = {
  state: 'idle',
  message: 'Check for updates to see if a newer version is available.',
  currentVersion: '',
  latestVersion: '',
  canInstall: false,
  installLabel: 'Install update',
  progress: null,
  releaseUrl: '',
  auto: false,
};

function updaterIsBusy(state) {
  return ['checking', 'downloading', 'verifying', 'installing'].includes(state);
}

function updateUpdaterUI() {
  const status = $('#updateStatus');
  if (status) {
    status.textContent = updaterState.message || 'Update status is unavailable.';
  }

  const checkBtn = $('#updateCheckBtn');
  const installBtn = $('#updateInstallBtn');
  const busy = updaterIsBusy(updaterState.state);

  if (checkBtn) {
    checkBtn.disabled = updaterBridgeKind === 'none' || busy;
    checkBtn.textContent = (updaterState.state === 'idle' || updaterState.state === 'unsupported')
      ? 'Check for updates' : 'Check again';
  }

  if (installBtn) {
    const shouldShow = updaterBridgeKind !== 'none' && updaterState.canInstall && !busy;
    installBtn.hidden = !shouldShow;
    installBtn.disabled = !shouldShow;
    installBtn.textContent = updaterState.installLabel || 'Install update';
  }
}

function applyUpdaterStatus(raw) {
  if (!raw || typeof raw !== 'object') return;

  const previousState = updaterState.state;
  updaterState = {
    state: typeof raw.state === 'string' ? raw.state : 'idle',
    message: typeof raw.message === 'string' ? raw.message : '',
    currentVersion: typeof raw.currentVersion === 'string' ? raw.currentVersion : '',
    latestVersion: typeof raw.latestVersion === 'string' ? raw.latestVersion : '',
    canInstall: raw.canInstall === true,
    installLabel: typeof raw.installLabel === 'string' && raw.installLabel ? raw.installLabel : 'Install update',
    progress: Number.isFinite(Number(raw.progress)) ? Number(raw.progress) : null,
    releaseUrl: typeof raw.releaseUrl === 'string' ? raw.releaseUrl : '',
    auto: raw.auto === true,
  };

  const state = updaterState.state;
  updateUpdaterUI();

  if (state === 'checking') {
    updaterAnnouncedDownload = false;
  } else if (state === 'downloading' && updaterBridgeKind !== 'none') {
    if (!updaterAnnouncedDownload) {
      const target = updaterState.latestVersion ? ` ${updaterState.latestVersion}` : '';
      toast(`Downloading vbClock${target} update...`);
      updaterAnnouncedDownload = true;
    }
  } else if (state === 'installing' && updaterBridgeKind !== 'none') {
    if (!updaterAnnouncedDownload) {
      const target = updaterState.latestVersion ? ` ${updaterState.latestVersion}` : '';
      toast(`Installing vbClock${target}...`);
      updaterAnnouncedDownload = true;
    }
  }

  const terminal = ['up-to-date', 'available', 'error', 'unsupported'].includes(state);
  if (terminal) {
    updaterAnnouncedDownload = false;
    if (state === 'available' && updaterState.auto && !updaterManualPending && previousState !== 'available') {
      toast(updaterState.latestVersion
        ? `vbClock ${updaterState.latestVersion} is available. Open Settings > Updates for update options.`
        : 'An update is available in Settings > Updates.');
    }
    if (updaterManualPending) {
      updaterManualPending = false;
      if (state === 'up-to-date') {
        toast(updaterState.message || 'vbClock is up to date.');
      } else if (state === 'available') {
        toast(updaterState.latestVersion
          ? `vbClock ${updaterState.latestVersion} is available.`
          : 'An update is available.');
      } else if (state === 'error') {
        toast(updaterState.message || 'Update check failed.');
      }
    } else if (state === 'error' && ['downloading', 'verifying', 'installing'].includes(previousState)) {
      toast(updaterState.message || 'The update failed.');
    }
  }
}

function requestUpdateCheck(auto) {
  if (updaterBridgeKind === 'webview') {
    window.chrome.webview.postMessage({ type: 'vbclock:update', action: 'check', auto: Boolean(auto) });
    return;
  }
  if (updaterBridgeKind === 'electron' && updaterBridge && typeof updaterBridge.check === 'function') {
    updaterBridge.check(Boolean(auto)).then(applyUpdaterStatus).catch(() => {
      applyUpdaterStatus({ state: 'error', message: 'Update check failed.' });
    });
  }
}

function requestUpdateInstall() {
  if (updaterBridgeKind === 'webview') {
    window.chrome.webview.postMessage({ type: 'vbclock:update', action: 'install' });
    return;
  }
  if (updaterBridgeKind === 'electron' && updaterBridge && typeof updaterBridge.install === 'function') {
    updaterBridge.install().then(applyUpdaterStatus).catch(() => {
      applyUpdaterStatus({ state: 'error', message: 'The update could not be started.' });
    });
  }
}

function onUpdaterClick(event) {
  const button = event.target.closest('[data-update-action]');
  if (!button || button.disabled) return;
  if (button.dataset.updateAction === 'check') {
    updaterManualPending = updaterBridgeKind !== 'none';
    requestUpdateCheck(false);
  } else if (button.dataset.updateAction === 'install') {
    updaterManualPending = false;
    requestUpdateInstall();
  }
}

function onAutoUpdateChanged(enabled) {
  if (!enabled || updaterBridgeKind === 'none') return;
  requestUpdateCheck(true);
}

function initUpdater() {
  if (updaterStarted) return;
  updaterStarted = true;

  const webview = window.chrome && window.chrome.webview;
  const electron = window.vbClock && window.vbClock.updater;

  if (webview && typeof webview.postMessage === 'function') {
    updaterBridgeKind = 'webview';
    webview.addEventListener('message', (event) => {
      const data = event.data;
      if (data && data.type === 'vbclock:update-status') {
        applyUpdaterStatus(data);
      }
    });
    webview.postMessage({ type: 'vbclock:update', action: 'get' });
  } else if (electron && typeof electron === 'object') {
    updaterBridgeKind = 'electron';
    updaterBridge = electron;
    if (typeof electron.onStatus === 'function') {
      electron.onStatus((status) => applyUpdaterStatus(status));
    }
    if (typeof electron.getStatus === 'function') {
      electron.getStatus().then(applyUpdaterStatus).catch(() => {});
    }
  } else {
    updaterBridgeKind = 'none';
    applyUpdaterStatus({
      state: 'unsupported',
      message: 'Update checks are available in the vbClock desktop app.',
    });
  }

  document.addEventListener('click', onUpdaterClick);

  if (updaterBridgeKind !== 'none' && settings.autoUpdate !== false) {
    setTimeout(() => {
      if (settings.autoUpdate !== false) requestUpdateCheck(true);
    }, 900);
  }
}
