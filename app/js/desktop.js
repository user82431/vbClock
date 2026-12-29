/* vbClock — desktop shell bridge: tray, startup, background scheduling and ring notifications */

'use strict';

const desktopBridge = {
  kind: 'none', // 'webview' | 'electron' | 'none'
  webview: null,
  electron: null,
  hidden: false,
  startup: { supported: false, enabled: false, error: '' },
};

function hasDesktopShell() {
  return desktopBridge.kind !== 'none';
}

function isDesktopHidden() {
  return desktopBridge.hidden === true;
}

function postWebViewMessage(payload) {
  if (desktopBridge.kind !== 'webview' || !desktopBridge.webview) return;
  try {
    desktopBridge.webview.postMessage(payload);
  } catch (err) {
    /* shell bridge unavailable */
  }
}

function applyStartupStatus(raw) {
  if (!raw || typeof raw !== 'object') return;
  const supported = raw.supported !== false;
  const enabled = raw.enabled === true;
  const error = typeof raw.error === 'string' ? raw.error : '';
  desktopBridge.startup = { supported, enabled, error };
  if (supported && settings.startWithSystem !== enabled) {
    settings.startWithSystem = enabled;
    saveSettings();
  }
  if (typeof syncSettingsUI === 'function') syncSettingsUI();
  if (error) toast(`Startup setting could not be changed: ${error}`);
}

function requestStartupStatus() {
  if (desktopBridge.kind === 'webview') {
    postWebViewMessage({ type: 'vbclock:startup', action: 'get' });
  } else if (desktopBridge.kind === 'electron' && desktopBridge.electron && desktopBridge.electron.startup) {
    desktopBridge.electron.startup.get().then(applyStartupStatus).catch(() => {});
  }
}

function onStartWithSystemChanged(enabled) {
  const next = Boolean(enabled);
  if (desktopBridge.kind === 'webview') {
    postWebViewMessage({ type: 'vbclock:startup', action: 'set', enabled: next });
    return;
  }
  if (desktopBridge.kind === 'electron' && desktopBridge.electron && desktopBridge.electron.startup) {
    desktopBridge.electron.startup.set(next).then(applyStartupStatus).catch(() => {
      applyStartupStatus({
        supported: true,
        enabled: !next,
        error: 'The startup setting could not be saved.',
      });
    });
    return;
  }
  if (next) {
    settings.startWithSystem = false;
    saveSettings();
    if (typeof syncSettingsUI === 'function') syncSettingsUI();
    toast('Start with system is available in the vbClock desktop app.');
  }
}

function onRunInBackgroundChanged(enabled) {
  const next = enabled !== false;
  if (desktopBridge.kind === 'webview') {
    postWebViewMessage({ type: 'vbclock:background', enabled: next });
  } else if (desktopBridge.kind === 'electron' && desktopBridge.electron && typeof desktopBridge.electron.setRunInBackground === 'function') {
    try { desktopBridge.electron.setRunInBackground(next); } catch (err) { /* shell bridge unavailable */ }
  }
}

function runDesktopWake() {
  if (typeof heartbeat === 'function') heartbeat();
  if (typeof startClockLoop === 'function' && !document.hidden) startClockLoop();
  syncDesktopSchedule();
}

function handleShellVisibility(hidden) {
  desktopBridge.hidden = hidden === true;
  if (desktopBridge.hidden) {
    if (typeof stopClockLoop === 'function') stopClockLoop();
  } else {
    if (typeof startClockLoop === 'function') startClockLoop();
    if (typeof heartbeat === 'function') heartbeat();
  }
  if (typeof scheduleHeartbeat === 'function') scheduleHeartbeat();
  syncDesktopSchedule();
}

function initDesktopBridge() {
  const webview = window.chrome && window.chrome.webview;
  const electronDesktop = window.vbClock && window.vbClock.desktop;
  if (webview && typeof webview.postMessage === 'function') {
    desktopBridge.kind = 'webview';
    desktopBridge.webview = webview;
    webview.addEventListener('message', (event) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'vbclock:startup-status') {
        applyStartupStatus(data);
      } else if (data.type === 'vbclock:wake') {
        runDesktopWake();
      } else if (data.type === 'vbclock:visibility') {
        handleShellVisibility(data.hidden === true);
      }
    });
  } else if (electronDesktop && typeof electronDesktop === 'object') {
    desktopBridge.kind = 'electron';
    desktopBridge.electron = electronDesktop;
    if (typeof electronDesktop.onWake === 'function') {
      electronDesktop.onWake(() => runDesktopWake());
    }
  } else {
    desktopBridge.kind = 'none';
  }
  requestStartupStatus();
  onRunInBackgroundChanged(settings.runInBackground !== false);
}

/* ---------- next wake-up calculation ---------- */

function zonedTimeToUtc(year, month, day, hour, minute, tz) {
  // Convert a wall-clock time in `tz` to a UTC millisecond timestamp.
  // We iterate because zone offsets can depend on the instant (DST).
  const target = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  let guess = target;
  for (let i = 0; i < 4; i += 1) {
    const parts = zonePartsAt(new Date(guess), tz);
    const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.h, parts.m, parts.s, 0);
    const offset = guess - asUtc; // local-numeric minus actual UTC
    const next = target + offset; // desired local-numeric -> UTC
    if (next === guess) break;
    guess = next;
  }
  return guess;
}

function nextAlarmOccurrence(alarm, now) {
  if (!alarm || !alarm.enabled) return 0;
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(alarm.time || ''));
  if (!match) return 0;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const tz = settings.timeZone;
  const today = zonePartsAt(new Date(now), tz);

  if (alarm.date) {
    const parsed = parseAlarmDate(alarm.date);
    if (!parsed) return 0;
    const candidate = zonedTimeToUtc(parsed.year, parsed.month, parsed.day, hour, minute, tz);
    return candidate > now ? candidate : 0;
  }

  const days = Array.isArray(alarm.days) ? alarm.days : [];
  if (days.length) {
    for (let offset = 0; offset <= 7; offset += 1) {
      const day = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
      if (!days.includes(day.getUTCDay())) continue;
      const candidate = zonedTimeToUtc(
        day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hour, minute, tz,
      );
      if (candidate > now) return candidate;
    }
    return 0;
  }

  // Legacy one-time alarm without a date: today at the chosen time, or tomorrow.
  for (let offset = 0; offset <= 1; offset += 1) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
    const candidate = zonedTimeToUtc(
      day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), hour, minute, tz,
    );
    if (candidate > now) return candidate;
  }
  return 0;
}

function computeNextWakeAt(now) {
  let next = 0;
  const consider = (value) => {
    if (!Number.isFinite(value) || value <= now) return;
    if (!next || value < next) next = value;
  };
  if (typeof alarms !== 'undefined' && Array.isArray(alarms)) {
    alarms.forEach((alarm) => consider(nextAlarmOccurrence(alarm, now)));
  }
  if (typeof snoozes !== 'undefined' && Array.isArray(snoozes)) {
    snoozes.forEach((snooze) => consider(Number(snooze.dueAt)));
  }
  if (typeof timer !== 'undefined' && timer && timer.running) {
    consider(Number(timer.endAt));
  }
  if (typeof extraTimers !== 'undefined' && Array.isArray(extraTimers)) {
    extraTimers.forEach((t) => { if (t && t.running) consider(Number(t.endAt)); });
  }
  return next;
}

function syncDesktopSchedule() {
  const nextAt = computeNextWakeAt(Date.now());
  if (desktopBridge.kind === 'webview') {
    postWebViewMessage({ type: 'vbclock:schedule', nextAt });
  } else if (desktopBridge.kind === 'electron' && desktopBridge.electron && typeof desktopBridge.electron.schedule === 'function') {
    try {
      desktopBridge.electron.schedule(nextAt);
    } catch (err) {
      /* shell bridge unavailable */
    }
  }
}

/* ---------- ring notifications ---------- */

function notifyDesktopRing(ring) {
  if (!ring) return;
  const payload = {
    kind: ring.kind === 'timer' ? 'timer' : 'alarm',
    title: String(ring.title || (ring.kind === 'timer' ? 'Timer complete' : 'Alarm')).slice(0, 80),
    sub: String(ring.sub || '').slice(0, 160),
  };
  if (desktopBridge.kind === 'webview') {
    postWebViewMessage({
      type: 'vbclock:ring',
      kind: payload.kind,
      title: payload.title,
      sub: payload.sub,
    });
  } else if (desktopBridge.kind === 'electron' && desktopBridge.electron && typeof desktopBridge.electron.ring === 'function') {
    try {
      desktopBridge.electron.ring(payload);
    } catch (err) {
      /* shell bridge unavailable */
    }
  }
}

function notifyDesktopRingDismissed() {
  if (desktopBridge.kind === 'webview') {
    postWebViewMessage({ type: 'vbclock:ring-dismissed' });
  } else if (desktopBridge.kind === 'electron' && desktopBridge.electron && typeof desktopBridge.electron.ringDismissed === 'function') {
    try {
      desktopBridge.electron.ringDismissed();
    } catch (err) {
      /* shell bridge unavailable */
    }
  }
}
