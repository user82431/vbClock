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
}

function heartbeat() {
  const now = Date.now();
  const parts = getLiveParts(now);

  updateZoneChip();
  checkSnoozes(now);
  checkAlarms(parts);
  if (typeof updateAlarmCountdowns === 'function') updateAlarmCountdowns();

  if (settings.tickSound && !document.hidden && !isDesktopHidden()) playTick();

  if (timer.running && now >= timer.endAt) finishTimer();
}

let heartbeatTimer = 0;

function scheduleHeartbeat() {
  if (heartbeatTimer) clearTimeout(heartbeatTimer);
  const hidden = document.hidden || isDesktopHidden();
  const delay = hidden ? 15000 : 1000;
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

function init() {
  initDesktopBridge();
  initAlarmForm();
  initAlarmList();
  initRingControls();
  initTimer();
  initSettings();
  initUpdater();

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
