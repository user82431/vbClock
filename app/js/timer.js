/* vbClock — countdown timer */

'use strict';

const TIMER_CIRCUMFERENCE = 2 * Math.PI * 88;
const TIMER_PRESETS = [1, 3, 5, 10, 15, 25, 45, 60];

const timer = {
  duration: settings.timerDefault * 60000,
  remaining: settings.timerDefault * 60000,
  endAt: 0,
  endLabel: '',
  running: false,
  done: false,
};

let timerTextCache = '';
let timerSubCache = '';

function readTimerInputs() {
  const hours = clamp(Math.round(Number($('#tHours').value) || 0), 0, 99);
  const minutes = clamp(Math.round(Number($('#tMins').value) || 0), 0, 59);
  const seconds = clamp(Math.round(Number($('#tSecs').value) || 0), 0, 59);
  $('#tHours').value = String(hours);
  $('#tMins').value = String(minutes);
  $('#tSecs').value = String(seconds);
  return ((hours * 60 + minutes) * 60 + seconds) * 1000;
}

function writeTimerInputs(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  $('#tHours').value = String(Math.floor(total / 3600));
  $('#tMins').value = String(Math.floor((total % 3600) / 60));
  $('#tSecs').value = String(total % 60);
}

function setTimerFromInputs() {
  const ms = readTimerInputs();
  timer.duration = ms;
  timer.remaining = ms;
  timer.endAt = 0;
  timer.done = false;
  timerTextCache = '';
  timerSubCache = '';
  updateTimerButtons();
  updateTimerDisplay();
  refreshAlarmSchedule();
}

function formatDuration(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

function zoneTimeString(date) {
  const parts = zonePartsAt(date, settings.timeZone);
  return formatClock(parts.h, parts.m, 0, false);
}

function updateTimerButtons() {
  const start = $('#timerStart');
  const reset = $('#timerReset');
  if (!start || !reset) return;
  start.textContent = timer.running
    ? 'Pause'
    : timer.remaining < timer.duration && timer.remaining > 0 && !timer.done
      ? 'Resume'
      : 'Start';
  $('#tHours').disabled = timer.running;
  $('#tMins').disabled = timer.running;
  $('#tSecs').disabled = timer.running;
  reset.disabled = false;

  const dot = $('#timerDot');
  if (dot) dot.hidden = !timer.running;
}

function updateTimerDisplay() {
  const timeEl = $('#timerTime');
  if (!timeEl) return;

  const remaining = timer.running ? Math.max(0, timer.endAt - Date.now()) : timer.remaining;

  const text = formatDuration(remaining);
  if (text !== timerTextCache) {
    timeEl.textContent = text;
    timerTextCache = text;
  }

  let sub;
  if (timer.done) sub = 'Done';
  else if (timer.running) sub = `Ends at ${timer.endLabel}`;
  else if (timer.remaining > 0 && timer.remaining < timer.duration) sub = 'Paused';
  else sub = 'Ready';

  if (sub !== timerSubCache) {
    $('#timerSub').textContent = sub;
    timerSubCache = sub;
  }

  const progressEl = $('#ringProgress');
  if (progressEl) {
    const progress = timer.duration > 0 ? clamp(1 - remaining / timer.duration, 0, 1) : 0;
    progressEl.style.strokeDashoffset = String(TIMER_CIRCUMFERENCE * (1 - progress));
  }
}

function startTimer() {
  if (timer.remaining <= 0 || timer.done) setTimerFromInputs();
  if (timer.remaining <= 0) {
    toast('Set a duration above zero first.');
    return;
  }
  unlockAudio();
  timer.running = true;
  timer.done = false;
  timer.endAt = Date.now() + timer.remaining;
  timer.endLabel = zoneTimeString(new Date(timer.endAt));
  timerTextCache = '';
  timerSubCache = '';
  updateTimerButtons();
  updateTimerDisplay();
  refreshAlarmSchedule();
}

function pauseTimer() {
  timer.remaining = Math.max(0, timer.endAt - Date.now());
  timer.running = false;
  timer.endAt = 0;
  timerTextCache = '';
  timerSubCache = '';
  updateTimerButtons();
  updateTimerDisplay();
  refreshAlarmSchedule();
}

function toggleTimer() {
  if (timer.running) pauseTimer();
  else startTimer();
}

function resetTimer() {
  timer.running = false;
  timer.endAt = 0;
  setTimerFromInputs();
  updateTimerButtons();
  updateTimerDisplay();
}

function finishTimer() {
  timer.running = false;
  timer.remaining = 0;
  timer.done = true;
  timerTabCacheReset();
  updateTimerButtons();
  updateTimerDisplay();
  refreshAlarmSchedule();
  enqueueRing({
    kind: 'timer',
    title: 'Timer complete',
    sub: 'Your countdown has finished.',
    sound: settings.timerSound,
  });
}

function timerTabCacheReset() {
  timerTextCache = '';
  timerSubCache = '';
}

function initTimer() {
  if (!$('#timerTime')) return;

  const progress = $('#ringProgress');
  if (progress) {
    progress.style.strokeDasharray = String(TIMER_CIRCUMFERENCE);
    progress.style.strokeDashoffset = '0';
  }

  writeTimerInputs(settings.timerDefault * 60000);
  setTimerFromInputs();

  const presets = $('#timerPresets');
  TIMER_PRESETS.forEach((minutes) => {
    const button = h('button', 'preset', `${minutes}m`);
    button.type = 'button';
    button.addEventListener('click', () => {
      timer.running = false;
      timer.done = false;
      writeTimerInputs(minutes * 60000);
      setTimerFromInputs();
      timerTabCacheReset();
      updateTimerButtons();
      updateTimerDisplay();
    });
    presets.append(button);
  });

  $('#timerStart').addEventListener('click', toggleTimer);
  $('#timerReset').addEventListener('click', resetTimer);

  ['#tHours', '#tMins', '#tSecs'].forEach((selector) => {
    $(selector).addEventListener('change', () => {
      if (!timer.running) {
        setTimerFromInputs();
        timerTabCacheReset();
      }
    });
  });

  initQuickTimers();
}

function onTimerDefaultChanged() {
  if (!timer.running && !timer.done && timer.remaining === timer.duration) {
    writeTimerInputs(settings.timerDefault * 60000);
    setTimerFromInputs();
  }
}

/* ---------- multiple labeled quick timers ---------- */

let extraTimers = [];

function extraTimerRemaining(t, now) {
  return t.running ? Math.max(0, t.endAt - now) : t.remaining;
}

function renderExtraTimers() {
  const list = $('#timerList');
  if (!list) return;
  const now = Date.now();
  list.textContent = '';
  if (!extraTimers.length) {
    list.append(h('div', 'empty-state', 'No extra timers. Add one with a label and quick button.'));
    return;
  }
  extraTimers.forEach((t) => {
    const row = h('div', 'lap-item timer-row');
    row.dataset.extraId = t.id;
    const left = h('div', 'timer-row-main');
    left.append(h('span', 'lap-name', t.label || 'Timer'));
    const status = h('span', 'muted small', t.running ? 'Running' : (t.done ? 'Done' : 'Paused'));
    status.dataset.extraStatus = t.id;
    left.append(status);
    row.append(left);
    const time = h('span', 'lap-total', formatDuration(extraTimerRemaining(t, now)));
    time.dataset.extraTime = t.id;
    row.append(time);
    const actions = h('div', 'timer-row-actions');
    const toggle = h('button', 'mini-btn', t.running ? 'Pause' : (extraTimerRemaining(t, now) <= 0 ? 'Restart' : 'Start'));
    toggle.type = 'button';
    toggle.dataset.extraToggle = t.id;
    toggle.addEventListener('click', () => toggleExtraTimer(t.id));
    const del = h('button', 'icon-btn danger');
    del.type = 'button';
    del.title = 'Remove timer';
    del.setAttribute('aria-label', 'Remove timer');
    del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
    del.addEventListener('click', () => removeExtraTimer(t.id));
    actions.append(toggle, del);
    row.append(actions);
    list.append(row);
  });
}

function updateExtraTimerRows() {
  const now = Date.now();
  extraTimers.forEach((t) => {
    const remaining = extraTimerRemaining(t, now);
    const status = $(`#timerList [data-extra-status="${t.id}"]`);
    const statusText = t.running ? 'Running' : (t.done ? 'Done' : 'Paused');
    if (status && status.textContent !== statusText) status.textContent = statusText;
    const time = $(`#timerList [data-extra-time="${t.id}"]`);
    const timeText = formatDuration(remaining);
    if (time && time.textContent !== timeText) time.textContent = timeText;
    const toggle = $(`#timerList [data-extra-toggle="${t.id}"]`);
    const toggleText = t.running ? 'Pause' : (remaining <= 0 ? 'Restart' : 'Start');
    if (toggle && toggle.textContent !== toggleText) toggle.textContent = toggleText;
  });
}

function addExtraTimer(seconds) {
  const labelInput = $('#quickTimerLabel');
  const label = (labelInput && labelInput.value ? labelInput.value : '').trim() || `Timer ${extraTimers.length + 1}`;
  const now = Date.now();
  const ms = Math.max(1000, Math.round(Number(seconds) || 60) * 1000);
  extraTimers.push({ id: `${now}-${Math.random().toString(36).slice(2, 7)}`, label, duration: ms, remaining: ms, endAt: now + ms, running: true, done: false });
  if (labelInput) labelInput.value = '';
  unlockAudio();
  renderExtraTimers();
  refreshAlarmSchedule();
}

function toggleExtraTimer(id) {
  const t = extraTimers.find((x) => x.id === id);
  if (!t) return;
  const now = Date.now();
  if (t.running) {
    t.remaining = Math.max(0, t.endAt - now);
    t.running = false;
  } else {
    if (t.remaining <= 0) { t.remaining = t.duration; t.done = false; }
    t.endAt = now + t.remaining;
    t.running = true;
    t.done = false;
    unlockAudio();
  }
  renderExtraTimers();
  refreshAlarmSchedule();
}

function removeExtraTimer(id) {
  extraTimers = extraTimers.filter((x) => x.id !== id);
  renderExtraTimers();
  refreshAlarmSchedule();
}

function tickExtraTimers(now) {
  let changed = false;
  extraTimers.forEach((t) => {
    if (!t.running) return;
    if (now >= t.endAt) {
      t.running = false;
      t.remaining = 0;
      t.done = true;
      changed = true;
      enqueueRing({
        kind: 'timer',
        title: t.label || 'Timer complete',
        sub: 'Your countdown has finished.',
        sound: settings.timerSound,
      });
    }
  });
  if (changed) renderExtraTimers();
  else if (extraTimers.some((t) => t.running)) updateExtraTimerRows();
}

function initQuickTimers() {
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-add-timer]');
    if (!btn) return;
    addExtraTimer(Number(btn.dataset.addTimer) || 60);
  });
  renderExtraTimers();
}
