/* vbClock — alarms and the ringing overlay */

'use strict';

function parseAlarmDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return { year, month, day, weekday: date.getDay() };
}

function formatAlarmDate(value) {
  const parsed = parseAlarmDate(value);
  if (!parsed) return '';
  return `${WEEKDAYS_SHORT[parsed.weekday]}, ${MONTHS[parsed.month - 1]} ${parsed.day}, ${parsed.year}`;
}

function alarmDateKey(parts) {
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

function isDatedAlarmExpired(alarm, parts) {
  if (!alarm.date) return false;
  const today = alarmDateKey(parts);
  if (alarm.date < today) return true;
  if (alarm.date > today) return false;
  return alarm.time <= `${pad(parts.h)}:${pad(parts.m)}`;
}

function isValidAlarmTime(time) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(time || ''));
  if (!match) return false;
  return Number(match[1]) <= 23 && Number(match[2]) <= 59;
}

function sanitizeAlarms(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a) => a && isValidAlarmTime(a.time))
    .map((a) => {
      const days = Array.isArray(a.days) ? a.days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) : [];
      const date = days.length === 0 && parseAlarmDate(a.date) ? a.date : '';
      return {
        id: String(a.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
        time: a.time,
        label: String(a.label || '').slice(0, 40),
        days,
        date,
        enabled: a.enabled !== false,
        sound: SOUND_NAMES.some(([id]) => id === a.sound) ? a.sound : 'default',
      };
    });
}

let alarms = sanitizeAlarms(loadJSON(KEY_ALARMS, []));

function saveAlarms() {
  saveJSON(KEY_ALARMS, alarms);
}

function sanitizeSnoozes(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s) => s && Number.isFinite(Number(s.dueAt)))
    .map((s) => ({
      id: String(s.id || `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
      kind: s.kind === 'timer' ? 'timer' : 'alarm',
      title: String(s.title || 'Alarm').slice(0, 80),
      sub: String(s.sub || '').slice(0, 120),
      sound: SOUND_NAMES.some(([id]) => id === s.sound) ? s.sound : 'default',
      dueAt: Number(s.dueAt),
      snoozeCount: Math.max(0, Math.round(Number(s.snoozeCount) || 0)),
    }));
}

let snoozes = sanitizeSnoozes(loadJSON(KEY_SNOOZES, []));

function saveSnoozes() {
  saveJSON(KEY_SNOOZES, snoozes);
}

function refreshAlarmSchedule() {
  if (typeof syncDesktopSchedule === 'function') syncDesktopSchedule();
}

let alarmFormController = null;

function repeatSummary(alarm) {
  const days = alarm.days || [];
  if (!days.length) {
    if (alarm.date) {
      const formatted = formatAlarmDate(alarm.date);
      return formatted ? `Once · ${formatted}` : 'Once';
    }
    return 'Once';
  }
  if (days.length === 7) return 'Every day';
  const sorted = [...days].sort((a, b) => a - b);
  if (sorted.length === 5 && sorted.every((d) => d >= 1 && d <= 5)) return 'Weekdays';
  if (sorted.length === 2 && sorted[0] === 0 && sorted[1] === 6) return 'Weekends';
  return sorted.map((d) => WEEKDAYS_SHORT[d]).join(', ');
}

function formatTimeUntil(ms) {
  const total = Math.max(0, Math.round(ms / 60000));
  if (total <= 0) return 'less than 1 min';
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const minutes = total % 60;
  const parts = [];
  if (days > 0) parts.push(`${days} day${days === 1 ? '' : 's'}`);
  if (hours > 0) parts.push(`${hours} hr`);
  if (minutes > 0 && days === 0) parts.push(`${minutes} min`);
  return parts.join(' ') || 'less than 1 min';
}

function nextAlarmRingAt(alarm, now) {
  if (typeof nextAlarmOccurrence === 'function') return nextAlarmOccurrence(alarm, now);
  return 0;
}

function updateAlarmDot() {
  const dot = $('#alarmDot');
  if (dot) dot.hidden = !alarms.some((a) => a.enabled);
}

function updateAlarmCountdowns() {
  const now = Date.now();
  $$('#alarmList [data-alarm-next]').forEach((el) => {
    const alarm = alarms.find((a) => a.id === el.dataset.alarmNext);
    if (!alarm) {
      el.textContent = '';
      return;
    }
    const nextAt = alarm.enabled ? nextAlarmRingAt(alarm, now) : 0;
    const text = nextAt ? `Rings in ${formatTimeUntil(nextAt - now)}` : (alarm.enabled ? '' : 'Off');
    if (el.textContent !== text) el.textContent = text;
  });
}

function renderAlarms() {
  const list = $('#alarmList');
  if (!list) return;
  list.textContent = '';

  const count = $('#alarmCount');
  if (count) {
    const active = alarms.filter((a) => a.enabled).length;
    count.textContent = alarms.length ? `${active} active of ${alarms.length}` : '';
  }

  if (!alarms.length) {
    list.append(h('div', 'empty-state', 'No alarms yet. Add one to get started.'));
    updateAlarmDot();
    return;
  }

  alarms.sort((a, b) => a.time.localeCompare(b.time));

  alarms.forEach((alarm) => {
    const isEditing = Boolean(alarmFormController && alarmFormController.editingId === alarm.id);
    const item = h('div', `alarm-item${alarm.enabled ? '' : ' is-off'}${isEditing ? ' is-editing' : ''}`);

    const main = h('div', 'alarm-main');
    const time = h('div', 'alarm-time');
    const formatted = formatAlarmTime(alarm.time);
    if (settings.hour24) {
      time.textContent = formatted;
    } else {
      const suffix = formatted.slice(-2);
      time.append(document.createTextNode(formatted.slice(0, -3)));
      time.append(h('span', 'ap', suffix));
    }
    main.append(time);

    const meta = h('div', 'alarm-meta');
    meta.append(h('span', 'alarm-label', alarm.label || 'Alarm'));
    meta.append(h('span', 'alarm-repeat', repeatSummary(alarm)));
    const nextAt = alarm.enabled ? nextAlarmRingAt(alarm, Date.now()) : 0;
    const next = h('span', 'alarm-next');
    next.dataset.alarmNext = alarm.id;
    next.textContent = nextAt ? `Rings in ${formatTimeUntil(nextAt - Date.now())}` : (alarm.enabled ? '' : 'Off');
    meta.append(next);
    main.append(meta);
    item.append(main);

    const edit = h('button', 'icon-btn');
    edit.type = 'button';
    edit.dataset.alarmEdit = alarm.id;
    edit.title = 'Edit alarm';
    edit.setAttribute('aria-label', `Edit ${formatted} alarm`);
    edit.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>';
    item.append(edit);

    const toggle = h('label', 'switch small');
    const input = h('input');
    input.type = 'checkbox';
    input.checked = alarm.enabled;
    input.dataset.alarmToggle = alarm.id;
    input.setAttribute('aria-label', `Enable ${alarm.label || 'alarm'} at ${formatted}`);
    toggle.append(input, h('span', 'switch-track'));
    item.append(toggle);

    const del = h('button', 'icon-btn danger');
    del.type = 'button';
    del.dataset.alarmDel = alarm.id;
    del.title = 'Delete alarm';
    del.setAttribute('aria-label', `Delete ${formatted} alarm`);
    del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5"/></svg>';
    item.append(del);

    list.append(item);
  });

  updateAlarmDot();
}

/* ---------- alarm form ---------- */

function initAlarmForm() {
  const picker = $('#dayPicker');
  const dateInput = $('#alarmDate');
  const modeGroup = $('#repeatMode');
  const form = $('#alarmForm');
  const titleEl = $('#alarmFormTitle');
  const submitLabel = $('#alarmSubmitLabel');
  const submitIcon = $('#alarmSubmitIcon');
  const cancelBtn = $('#alarmCancel');
  const enabledRow = $('#alarmEnabledRow');
  const enabledInput = $('#alarmEnabled');
  let repeatMode = 'once';

  function updateRepeatHint() {
    const hint = $('#repeatHint');
    if (!hint) return;
    const selected = $$('#dayPicker button[aria-pressed="true"]')
      .map((b) => WEEKDAYS_SHORT[Number(b.dataset.day)]);
    hint.textContent = selected.length
      ? `Repeats ${selected.join(', ')}. Click a day to toggle it.`
      : 'Pick at least one day, or switch to Once.';
  }

  function updateDateBounds() {
    if (!dateInput) return;
    const today = alarmDateKey(getLiveParts(Date.now()));
    dateInput.min = today;
    if (!dateInput.value) dateInput.value = today;
  }

  function setRepeatMode(mode) {
    repeatMode = mode === 'weekly' ? 'weekly' : 'once';
    $$('#repeatMode [data-repeat-mode]').forEach((button) => {
      const active = button.dataset.repeatMode === repeatMode;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    const onceFields = $('#onceFields');
    const weeklyFields = $('#weeklyFields');
    if (onceFields) onceFields.hidden = repeatMode !== 'once';
    if (weeklyFields) weeklyFields.hidden = repeatMode !== 'weekly';
    if (dateInput) dateInput.required = repeatMode === 'once';
    updateRepeatHint();
  }

  function setDays(days) {
    const selected = new Set((days || []).map(Number));
    $$('#dayPicker button[data-day]').forEach((button) => {
      const on = selected.has(Number(button.dataset.day));
      button.setAttribute('aria-pressed', String(on));
      button.classList.toggle('is-on', on);
    });
    updateRepeatHint();
  }

  function resetForm() {
    if (alarmFormController) alarmFormController.editingId = null;
    if (form) form.reset();
    if (dateInput) dateInput.value = alarmDateKey(getLiveParts(Date.now()));
    updateDateBounds();
    setDays([]);
    setRepeatMode('once');
    if (enabledInput) enabledInput.checked = true;
    if (titleEl) titleEl.textContent = 'New alarm';
    if (submitLabel) submitLabel.textContent = 'Add alarm';
    if (submitIcon) submitIcon.style.display = '';
    if (cancelBtn) cancelBtn.hidden = true;
    if (enabledRow) enabledRow.hidden = true;
    renderAlarms();
  }

  function startEdit(id) {
    const alarm = alarms.find((a) => a.id === id);
    if (!alarm) return;
    if (alarmFormController) alarmFormController.editingId = alarm.id;

    const timeInput = $('#alarmTime');
    if (timeInput) timeInput.value = alarm.time;
    const labelInput = $('#alarmLabel');
    if (labelInput) labelInput.value = alarm.label || '';
    const soundInput = $('#alarmSound');
    if (soundInput) soundInput.value = alarm.sound || 'default';

    const weekly = Array.isArray(alarm.days) && alarm.days.length > 0;
    setRepeatMode(weekly ? 'weekly' : 'once');
    if (weekly) {
      setDays(alarm.days);
    } else {
      setDays([]);
      if (dateInput) {
        const today = alarmDateKey(getLiveParts(Date.now()));
        dateInput.min = today;
        dateInput.value = alarm.date || today;
      }
    }

    if (enabledInput) enabledInput.checked = alarm.enabled !== false;
    if (titleEl) titleEl.textContent = 'Edit alarm';
    if (submitLabel) submitLabel.textContent = 'Save changes';
    if (submitIcon) submitIcon.style.display = 'none';
    if (cancelBtn) cancelBtn.hidden = false;
    if (enabledRow) enabledRow.hidden = false;

    renderAlarms();
    if (form && typeof form.scrollIntoView === 'function') {
      form.scrollIntoView({ behavior: settings.reducedMotion ? 'auto' : 'smooth', block: 'nearest' });
    }
    if (timeInput && typeof timeInput.focus === 'function') {
      timeInput.focus({ preventScroll: true });
    }
  }

  alarmFormController = {
    editingId: null,
    startEdit,
    cancelEdit: resetForm,
    resetForm,
  };

  if (modeGroup) {
    modeGroup.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-repeat-mode]');
      if (!button) return;
      setRepeatMode(button.dataset.repeatMode);
    });
  }

  if (dateInput) {
    dateInput.addEventListener('focus', updateDateBounds);
  }

  if (picker) {
    picker.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-day]');
      if (!button) return;
      const on = button.getAttribute('aria-pressed') !== 'true';
      button.setAttribute('aria-pressed', String(on));
      button.classList.toggle('is-on', on);
      updateRepeatHint();
    });
  }

  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => resetForm());
  }

  updateDateBounds();
  setRepeatMode('once');

  if (!form) return;

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const time = $('#alarmTime').value;
    if (!/^\d{2}:\d{2}$/.test(time)) {
      toast('Pick a time for the alarm first.');
      return;
    }
    const label = $('#alarmLabel').value.trim();
    const sound = $('#alarmSound').value;
    const editingId = alarmFormController ? alarmFormController.editingId : null;
    const existing = editingId ? alarms.find((a) => a.id === editingId) : null;
    let days = [];
    let date = '';

    if (repeatMode === 'once') {
      date = dateInput ? dateInput.value : '';
      if (!parseAlarmDate(date)) {
        toast('Pick a date for the alarm.');
        return;
      }
      const parts = getLiveParts(Date.now());
      const today = alarmDateKey(parts);
      const nowTime = `${pad(parts.h)}:${pad(parts.m)}`;
      if (date < today || (date === today && time <= nowTime)) {
        toast('Pick a date and time in the future.');
        return;
      }
    } else {
      days = $$('#dayPicker button[aria-pressed="true"]').map((b) => Number(b.dataset.day));
      if (!days.length) {
        toast('Pick at least one day, or switch to Once.');
        return;
      }
    }

    const enabled = enabledInput ? enabledInput.checked : true;
    if (existing) {
      existing.time = time;
      existing.label = label;
      existing.days = days;
      existing.date = date;
      existing.sound = sound;
      existing.enabled = enabled;
    } else {
      alarms.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        time,
        label,
        days,
        date,
        enabled,
        sound,
      });
    }

    saveAlarms();
    resetForm();
    refreshAlarmSchedule();
    toast(existing
      ? `Alarm updated for ${formatAlarmTime(time)}.`
      : date
        ? `Alarm set for ${formatAlarmTime(time)} on ${formatAlarmDate(date)}.`
        : `Alarm set for ${formatAlarmTime(time)}.`);
  });
}

function initAlarmList() {
  const list = $('#alarmList');
  if (!list) return;

  list.addEventListener('change', (event) => {
    const toggle = event.target.closest('input[data-alarm-toggle]');
    if (!toggle) return;
    const alarm = alarms.find((a) => a.id === toggle.dataset.alarmToggle);
    if (!alarm) return;
    if (toggle.checked && isDatedAlarmExpired(alarm, getLiveParts(Date.now()))) {
      toggle.checked = false;
      toast('That alarm date has already passed.');
      return;
    }
    alarm.enabled = toggle.checked;
    saveAlarms();
    if (alarmFormController && alarmFormController.editingId === alarm.id) {
      const enabledInput = $('#alarmEnabled');
      if (enabledInput) enabledInput.checked = alarm.enabled;
    }
    renderAlarms();
    refreshAlarmSchedule();
  });

  list.addEventListener('click', (event) => {
    const edit = event.target.closest('button[data-alarm-edit]');
    if (edit) {
      if (alarmFormController) alarmFormController.startEdit(edit.dataset.alarmEdit);
      return;
    }

    const del = event.target.closest('button[data-alarm-del]');
    if (!del) return;
    const alarm = alarms.find((a) => a.id === del.dataset.alarmDel);
    alarms = alarms.filter((a) => a.id !== del.dataset.alarmDel);
    if (alarmFormController && alarmFormController.editingId === del.dataset.alarmDel) {
      alarmFormController.resetForm();
    }
    saveAlarms();
    renderAlarms();
    refreshAlarmSchedule();
    toast(alarm ? `Deleted the ${formatAlarmTime(alarm.time)} alarm.` : 'Alarm deleted.');
  });
}

/* ---------- firing ---------- */

let lastAlarmMinute = '';
let lastAlarmCheck = null;
const ALARM_CATCHUP_MINUTES = 15;

function partsMinuteOrdinal(parts) {
  return Math.floor(Date.UTC(parts.year, parts.month - 1, parts.day, parts.h, parts.m) / 60000);
}

function scheduledAlarmMoment(alarm, parts) {
  const [hour, minute] = String(alarm.time).split(':').map(Number);
  const current = Date.UTC(parts.year, parts.month - 1, parts.day, parts.h, parts.m);
  let when = Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute);
  if (when > current) when -= 86400000;
  const date = new Date(when);
  return {
    ordinal: Math.floor(when / 60000),
    dateKey: `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`,
    weekday: date.getUTCDay(),
  };
}

function checkAlarms(parts) {
  const minuteKey = `${parts.year}-${parts.month}-${parts.day} ${pad(parts.h)}:${pad(parts.m)}`;
  if (minuteKey === lastAlarmMinute) return;
  const currentOrdinal = partsMinuteOrdinal(parts);
  const previous = lastAlarmCheck;
  lastAlarmMinute = minuteKey;
  lastAlarmCheck = { key: minuteKey, ordinal: currentOrdinal };

  const hhmm = `${pad(parts.h)}:${pad(parts.m)}`;
  const today = alarmDateKey(parts);
  let changed = false;

  // An alarm is due when its minute is now, or when its minute fell inside a
  // short window since the previous check (for example after sleep/resume or
  // while the renderer was throttled in the background).
  function isDue(alarm) {
    if (alarm.time === hhmm) return true;
    if (!previous) return false;
    const gap = currentOrdinal - previous.ordinal;
    if (gap <= 0 || gap > ALARM_CATCHUP_MINUTES) return false;
    const moment = scheduledAlarmMoment(alarm, parts);
    return moment.ordinal > previous.ordinal && moment.ordinal <= currentOrdinal;
  }

  alarms.forEach((alarm) => {
    if (!alarm.enabled) return;

    if (alarm.date) {
      const due = isDue(alarm);
      if (due && alarm.date === scheduledAlarmMoment(alarm, parts).dateKey) {
        alarm.enabled = false;
        changed = true;
        enqueueRing({
          kind: 'alarm',
          title: alarm.label || 'Alarm',
          sub: `${formatAlarmTime(alarm.time)} · ${repeatSummary(alarm)}`,
          sound: alarm.sound === 'default' ? settings.alarmSound : alarm.sound,
        });
        return;
      }
      if (alarm.date < today || (alarm.date === today && alarm.time < hhmm)) {
        alarm.enabled = false;
        changed = true;
      }
      return;
    }

    if (!isDue(alarm)) return;
    if (alarm.days.length) {
      if (!alarm.days.includes(scheduledAlarmMoment(alarm, parts).weekday)) return;
    } else {
      alarm.enabled = false;
      changed = true;
    }

    enqueueRing({
      kind: 'alarm',
      title: alarm.label || 'Alarm',
      sub: `${formatAlarmTime(alarm.time)} · ${repeatSummary(alarm)}`,
      sound: alarm.sound === 'default' ? settings.alarmSound : alarm.sound,
    });
  });

  if (changed) {
    saveAlarms();
    renderAlarms();
  }
}

function checkSnoozes(now) {
  if (!snoozes.length) return;
  const due = snoozes.filter((snooze) => snooze.dueAt <= now);
  if (!due.length) return;
  snoozes = snoozes.filter((snooze) => snooze.dueAt > now);
  saveSnoozes();
  due.sort((a, b) => a.dueAt - b.dueAt).forEach((snooze) => {
    enqueueRing({
      kind: snooze.kind === 'timer' ? 'timer' : 'alarm',
      title: snooze.title || 'Alarm',
      sub: snooze.sub ? `${snooze.sub} · snoozed` : 'Snoozed',
      sound: snooze.sound || 'default',
      snoozeCount: Number(snooze.snoozeCount) || 0,
    });
  });
  refreshAlarmSchedule();
}

/* ---------- ring overlay ---------- */

const ringQueue = [];
let activeRing = null;
let ringStopSound = null;
let ringFlashTimer = null;
let ringChallengeAnswer = '';

function enqueueRing(item) {
  ringQueue.push(item);
  if (!activeRing) showNextRing();
}

function canSnoozeActiveRing() {
  if (!activeRing || activeRing.kind !== 'alarm') return false;
  if (!(settings.snooze > 0)) return false;
  const max = Math.max(0, Number(settings.snoozeMax) || 0);
  if (max > 0 && (activeRing.snoozeCount || 0) >= max) return false;
  return true;
}

function setupRingChallenge() {
  const wrap = $('#ringChallenge');
  const prompt = $('#ringChallengePrompt');
  const input = $('#ringChallengeAnswer');
  const err = $('#ringChallengeError');
  ringChallengeAnswer = '';
  if (input) input.value = '';
  if (err) err.textContent = '';
  const needsMath = activeRing && activeRing.kind === 'alarm' && settings.dismissChallenge === 'math';
  if (wrap) wrap.hidden = !needsMath;
  if (!needsMath) return;
  const a = 10 + Math.floor(Math.random() * 20);
  const b = 10 + Math.floor(Math.random() * 20);
  ringChallengeAnswer = String(a + b);
  if (prompt) prompt.textContent = `To dismiss, solve: ${a} + ${b} = ?`;
  if (input) setTimeout(() => { try { input.focus({ preventScroll: true }); } catch (e) {} }, 50);
}

function showNextRing() {
  activeRing = ringQueue.shift() || null;
  if (!activeRing) return;

  const ring = activeRing;
  ring.snoozeCount = Number(ring.snoozeCount) || 0;
  $('#ringKicker').textContent = ring.kind === 'timer' ? 'Timer' : 'Alarm';
  $('#ringTitle').textContent = ring.title;
  $('#ringSub').textContent = ring.sub || '';
  $('#ringOverlay').hidden = false;

  const snoozeBtn = $('#ringSnooze');
  const canSnooze = canSnoozeActiveRing();
  snoozeBtn.hidden = !canSnooze;
  snoozeBtn.textContent = settings.snooze > 0 ? `Snooze ${settings.snooze} min` : 'Snooze';

  const pulse = $('#ringPulse');
  if (pulse) pulse.style.background = '';

  setupRingChallenge();

  ringStopSound = playSound(ring.sound || settings.alarmSound, settings.volume / 100, true, { fadeIn: Boolean(settings.alarmVolumeFade) });
  startTitleFlash(ring.kind === 'timer' ? 'Timer done' : 'Alarm');
  if (typeof notifyDesktopRing === 'function') notifyDesktopRing(ring);
}

function dismissRing(force) {
  if (!force && activeRing && activeRing.kind === 'alarm' && settings.dismissChallenge === 'math') {
    const input = $('#ringChallengeAnswer');
    const err = $('#ringChallengeError');
    const answer = String(input ? input.value : '').trim();
    if (!answer || answer !== ringChallengeAnswer) {
      if (err) err.textContent = 'Incorrect answer. Solve the problem to stop the alarm.';
      if (input) { try { input.focus({ preventScroll: true }); } catch (e) {} }
      return;
    }
  }
  if (ringStopSound) {
    ringStopSound();
    ringStopSound = null;
  }
  $('#ringOverlay').hidden = true;
  const err = $('#ringChallengeError');
  if (err) err.textContent = '';
  document.title = APP_NAME;
  stopTitleFlash();
  activeRing = null;
  if (typeof notifyDesktopRingDismissed === 'function') notifyDesktopRingDismissed();
  refreshAlarmSchedule();
  if (ringQueue.length) setTimeout(showNextRing, 260);
}

function snoozeRing() {
  if (!activeRing || activeRing.kind !== 'alarm') return;
  if (!canSnoozeActiveRing()) return;
  const ring = { ...activeRing };
  const minutes = settings.snooze;
  const nextCount = (Number(ring.snoozeCount) || 0) + 1;
  // dismiss without challenge
  if (ringStopSound) { ringStopSound(); ringStopSound = null; }
  $('#ringOverlay').hidden = true;
  document.title = APP_NAME;
  stopTitleFlash();
  activeRing = null;
  if (typeof notifyDesktopRingDismissed === 'function') notifyDesktopRingDismissed();
  if (minutes > 0) {
    snoozes.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind: 'alarm',
      title: ring.title || 'Alarm',
      sub: ring.sub || '',
      sound: ring.sound || 'default',
      dueAt: Date.now() + minutes * 60000,
      snoozeCount: nextCount,
    });
    saveSnoozes();
    toast(`Snoozed for ${minutes} min.`);
  }
  refreshAlarmSchedule();
  if (ringQueue.length) setTimeout(showNextRing, 260);
}

function startTitleFlash(label) {
  stopTitleFlash();
  let on = false;
  ringFlashTimer = setInterval(() => {
    on = !on;
    document.title = on ? `${label} — ${APP_NAME}` : APP_NAME;
  }, 900);
}

function stopTitleFlash() {
  if (ringFlashTimer) {
    clearInterval(ringFlashTimer);
    ringFlashTimer = null;
  }
  document.title = APP_NAME;
}

function initRingControls() {
  $('#ringStop').addEventListener('click', () => dismissRing(false));
  $('#ringSnooze').addEventListener('click', snoozeRing);
  const answer = $('#ringChallengeAnswer');
  if (answer) {
    answer.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        dismissRing(false);
      }
    });
  }
}
