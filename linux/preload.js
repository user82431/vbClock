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
}));
