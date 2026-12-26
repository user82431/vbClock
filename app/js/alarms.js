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

function sanitizeAlarms(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((a) => a && typeof a.time === 'string' && /^\d{2}:\d{2}$/.test(a.time))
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

function updateAlarmDot() {
  const dot = $('#alarmDot');
  if (dot) dot.hidden = !alarms.some((a) => a.enabled);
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
    const item = h('div', `alarm-item${alarm.enabled ? '' : ' is-off'}`);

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
    main.append(meta);
    item.append(main);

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

  updateDateBounds();
  setRepeatMode('once');

  const form = $('#alarmForm');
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

    alarms.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      time,
      label,
      days,
      date,
      enabled: true,
      sound,
    });
    saveAlarms();
    renderAlarms();

    $('#alarmLabel').value = '';
    $('#alarmLabel').blur();
    toast(date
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
    renderAlarms();
  });

  list.addEventListener('click', (event) => {
    const del = event.target.closest('button[data-alarm-del]');
    if (!del) return;
    const alarm = alarms.find((a) => a.id === del.dataset.alarmDel);
    alarms = alarms.filter((a) => a.id !== del.dataset.alarmDel);
    saveAlarms();
    renderAlarms();
    toast(alarm ? `Deleted the ${formatAlarmTime(alarm.time)} alarm.` : 'Alarm deleted.');
  });
}

/* ---------- firing ---------- */

let lastAlarmMinute = '';

function checkAlarms(parts) {
  const minuteKey = `${parts.year}-${parts.month}-${parts.day} ${pad(parts.h)}:${pad(parts.m)}`;
  if (minuteKey === lastAlarmMinute) return;
  lastAlarmMinute = minuteKey;

  const hhmm = `${pad(parts.h)}:${pad(parts.m)}`;
  const today = alarmDateKey(parts);
  let changed = false;

  alarms.forEach((alarm) => {
    if (!alarm.enabled) return;

    if (alarm.date) {
      if (alarm.date === today && alarm.time === hhmm) {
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

    if (alarm.time !== hhmm) return;
    if (alarm.days.length && !alarm.days.includes(parts.weekday)) return;

    if (!alarm.days.length) {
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

/* ---------- ring overlay ---------- */

const ringQueue = [];
let activeRing = null;
let ringStopSound = null;
let ringFlashTimer = null;

function enqueueRing(item) {
  ringQueue.push(item);
  if (!activeRing) showNextRing();
}

function showNextRing() {
  activeRing = ringQueue.shift() || null;
  if (!activeRing) return;

  const ring = activeRing;
  $('#ringKicker').textContent = ring.kind === 'timer' ? 'Timer' : 'Alarm';
  $('#ringTitle').textContent = ring.title;
  $('#ringSub').textContent = ring.sub || '';
  $('#ringOverlay').hidden = false;

  const snoozeBtn = $('#ringSnooze');
  const canSnooze = ring.kind === 'alarm' && settings.snooze > 0;
  snoozeBtn.hidden = !canSnooze;
  snoozeBtn.textContent = `Snooze ${settings.snooze} min`;

  const pulse = $('#ringPulse');
  if (pulse) pulse.style.background = '';

  ringStopSound = playSound(ring.sound || settings.alarmSound, settings.volume / 100, true);
  startTitleFlash(ring.kind === 'timer' ? 'Timer done' : 'Alarm');
}

function dismissRing() {
  if (ringStopSound) {
    ringStopSound();
    ringStopSound = null;
  }
  $('#ringOverlay').hidden = true;
  document.title = APP_NAME;
  stopTitleFlash();
  activeRing = null;
  if (ringQueue.length) setTimeout(showNextRing, 260);
}

function snoozeRing() {
  if (!activeRing || activeRing.kind !== 'alarm') return;
  const ring = { ...activeRing };
  const minutes = settings.snooze;
  dismissRing();
  if (minutes > 0) {
    setTimeout(() => {
      enqueueRing({
        ...ring,
        sub: ring.sub ? `${ring.sub} · snoozed` : 'Snoozed',
      });
    }, minutes * 60000);
    toast(`Snoozed for ${minutes} min.`);
  }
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
  $('#ringStop').addEventListener('click', dismissRing);
  $('#ringSnooze').addEventListener('click', snoozeRing);
}
