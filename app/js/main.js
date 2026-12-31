/* vbClock — navigation, heartbeat and startup */

'use strict';

function setView(view) {
  const next = VIEW_META[view] ? view : 'clock';
  $$('.rail-btn[data-view]').forEach((button) => {
    button.classList.toggle('is-active', button.dataset.view === next);
  });
  $$('.view').forEach((section) => {
    section.classList.toggle('is-active', section.id === `view-${next}`);
  });
  const [title, sub] = VIEW_META[next];
  $('#pageTitle').textContent = title;
  $('#pageSub').textContent = sub;
  saveJSON(KEY_VIEW, next);

  if (next === 'timer') {
    updateTimerButtons();
    updateTimerDisplay();
  }
  if (next === 'settings') syncSettingsUI();
  if (next === 'clock') startClockLoop(); else stopClockLoop();
}

function heartbeat() {
  const now = Date.now();
  const parts = getLiveParts(now);

  updateZoneChip();
  checkSnoozes(now);
  checkAlarms(parts);
  if (typeof updateAlarmCountdowns === 'function') updateAlarmCountdowns();
  if (typeof tickStopwatch === 'function') tickStopwatch(now);
  if (typeof tickExtraTimers === 'function') tickExtraTimers(now);
  if (typeof updateBedsideMode === 'function') updateBedsideMode(parts);

  if (settings.tickSound && !document.hidden && !isDesktopHidden()) playTick();

  if (timer.running && now >= timer.endAt) finishTimer();
  if (typeof updateTimerDisplay === 'function') updateTimerDisplay();
}

let heartbeatTimer = 0;

function scheduleHeartbeat() {
  if (heartbeatTimer) clearTimeout(heartbeatTimer);
  const hidden = document.hidden || isDesktopHidden();
  const delay = hidden ? 15000 : Math.max(50, 1000 - (Date.now() % 1000) + 5);
  heartbeatTimer = setTimeout(() => {
    heartbeatTimer = 0;
    heartbeat();
    scheduleHeartbeat();
  }, delay);
}

function onVisibilityChange() {
  if (document.hidden) {
    stopClockLoop();
  } else {
    startClockLoop();
    heartbeat();
  }
  scheduleHeartbeat();
  refreshAlarmSchedule();
}

function initBedsideMode() {
  const btn = $('#standbyBtn');
  const overlay = $('#standbyOverlay');
  const exit = $('#standbyExit');
  if (!btn || !overlay) return;
  const close = () => {
    overlay.hidden = true;
    document.documentElement.classList.remove('standby-active');
    try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {}); } catch (err) {}
  };
  btn.addEventListener('click', () => {
    overlay.hidden = false;
    document.documentElement.classList.add('standby-active');
    updateBedsideMode(getLiveParts(Date.now()));
    try { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); } catch (err) {}
  });
  if (exit) exit.addEventListener('click', close);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !overlay.hidden) close(); });
}

function updateBedsideMode(parts) {
  const overlay = $('#standbyOverlay');
  if (!overlay || overlay.hidden) return;
  const timeEl = $('#standbyTime');
  const dateEl = $('#standbyDate');
  const nextEl = $('#standbyNext');
  if (timeEl) timeEl.textContent = formatClock(parts.h, parts.m, parts.s, settings.showSeconds);
  if (dateEl) dateEl.textContent = `${WEEKDAYS[parts.weekday]}, ${MONTHS[parts.month - 1]} ${parts.day}`;
  if (nextEl) {
    let nextText = '';
    if (typeof nextAlarmRingAt === 'function' && Array.isArray(alarms)) {
      const now = Date.now();
      let best = 0;
      let bestLabel = '';
      alarms.forEach((a) => {
        const at = a.enabled ? nextAlarmRingAt(a, now) : 0;
        if (at && (!best || at < best)) { best = at; bestLabel = a.label || 'Alarm'; }
      });
      if (best) nextText = `Next alarm: ${bestLabel} in ${formatTimeUntil(best - now)}`;
    }
    nextEl.textContent = nextText;
  }
}

function init() {
  initDesktopBridge();
  initAlarmForm();
  initAlarmList();
  initRingControls();
  initTimer();
  if (typeof initStopwatch === 'function') initStopwatch();
  initSettings();
  initUpdater();
  initBedsideMode();
  if (typeof loadCustomSoundBuffer === 'function') {
    loadCustomSoundBuffer().then(() => {
      if (typeof getCustomSoundName === 'function') {
        const name = getCustomSoundName();
        if (name && !settings.alarmSoundCustomName) {
          settings.alarmSoundCustomName = name;
          saveSettings();
        }
      }
      const nameEl = document.getElementById('customSoundName');
      if (nameEl) nameEl.textContent = settings.alarmSoundCustomName || (typeof getCustomSoundName === 'function' && getCustomSoundName()) || 'No file selected';
    }).catch(() => {});
  }

  applySettings();
  renderAlarms();
  updateZoneChip();

  $$('.rail-btn[data-view]').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.view));
  });

  $('#themeQuick').addEventListener('click', toggleTheme);
  $('#zoneChip').addEventListener('click', focusTimeZoneSetting);

  setView(loadJSON(KEY_VIEW, 'clock'));

  startClockLoop();
  heartbeat();
  scheduleHeartbeat();
  refreshAlarmSchedule();
  document.addEventListener('visibilitychange', onVisibilityChange);
}

document.addEventListener('DOMContentLoaded', init);
