/* Minimal, isolated bridge between the vbClock UI and the Electron shell. */

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_THEMES = new Set(['light', 'dark']);

const updater = Object.freeze({
  getStatus() {
    return ipcRenderer.invoke('vbclock:update:get');
  },
  check(auto) {
    return ipcRenderer.invoke('vbclock:update:check', { auto: Boolean(auto) });
  },
  install() {
    return ipcRenderer.invoke('vbclock:update:install');
  },
  onStatus(callback) {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, status) => callback(status);
    ipcRenderer.on('vbclock:update-status', listener);
    return () => ipcRenderer.removeListener('vbclock:update-status', listener);
  },
});

const desktop = Object.freeze({
  ring(payload) {
    const safe = payload && typeof payload === 'object' ? {
      kind: payload.kind === 'timer' ? 'timer' : 'alarm',
      title: String(payload.title || '').slice(0, 120),
      sub: String(payload.sub || '').slice(0, 200),
    } : {};
    return ipcRenderer.invoke('vbclock:ring', safe);
  },
  ringDismissed() {
    return ipcRenderer.invoke('vbclock:ring-dismissed');
  },
  schedule(nextAt) {
    const value = Number(nextAt);
    return ipcRenderer.invoke('vbclock:schedule', { nextAt: Number.isFinite(value) ? value : 0 });
  },
  onWake(callback) {
    if (typeof callback !== 'function') return () => {};
    const listener = () => callback();
    ipcRenderer.on('vbclock:wake', listener);
    return () => ipcRenderer.removeListener('vbclock:wake', listener);
  },
  setRunInBackground(enabled) {
    return ipcRenderer.invoke('vbclock:background:set', { enabled: enabled !== false });
  },
  startup: Object.freeze({
    get() {
      return ipcRenderer.invoke('vbclock:startup:get');
    },
    set(enabled) {
      return ipcRenderer.invoke('vbclock:startup:set', { enabled: Boolean(enabled) });
    },
  }),
});

contextBridge.exposeInMainWorld('vbClock', Object.freeze({
  setState(state) {
    if (!state || typeof state !== 'object') return;
    const theme = ALLOWED_THEMES.has(state.theme) ? state.theme : 'light';
    const accent = typeof state.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(state.accent)
      ? state.accent
      : '#0067c0';
    ipcRenderer.send('vbclock:state', { theme, accent });
  },
  updater,
  desktop,
}));
