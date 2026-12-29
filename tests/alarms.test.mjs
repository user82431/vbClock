#!/usr/bin/env node
/* Verifies one-time dated alarms, weekly alarms and legacy one-time alarms. */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'app/js/alarms.js'), 'utf8');

function createHarness(initialAlarms = [], initialSnoozes = []) {
  const rings = [];
  const saved = [];
  let currentParts = { year: 2026, month: 12, day: 26, h: 12, m: 0, s: 0, weekday: 6 };

  const context = {
    console,
    Date,
    Math,
    JSON,
    String,
    Number,
    Array,
    RegExp,
    Object,
    SOUND_NAMES: [
      ['chime', 'Chime'],
      ['bell', 'Bell'],
      ['beep', 'Beep'],
      ['digital', 'Digital'],
      ['gentle', 'Gentle'],
    ],
    WEEKDAYS_SHORT: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    MONTHS: [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
    ],
    pad: (n) => String(n).padStart(2, '0'),
    KEY_ALARMS: 'vbclock.alarms.v1',
    KEY_SNOOZES: 'vbclock.snoozes.v1',
    loadJSON: (key, fallback) => {
      if (key === 'vbclock.alarms.v1') return initialAlarms;
      if (key === 'vbclock.snoozes.v1') return initialSnoozes;
      return fallback;
    },
    saveJSON: (key, value) => {
      saved.push({ key, value: JSON.parse(JSON.stringify(value)) });
    },
    $: () => null,
    $$: () => [],
    h: () => ({}),
    document: { createElement: () => ({}), createTextNode: () => ({}) },
    settings: { alarmSound: 'chime', hour24: false },
    formatAlarmTime: (time) => time,
    getLiveParts: () => currentParts,
    toast: () => {},
    enqueueRing: (item) => {
      rings.push(item);
    },
    setTimeout,
    clearInterval,
    setInterval,
  };

  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'alarms.js' });
  context.enqueueRing = (item) => {
    rings.push(item);
  };

  return {
    rings,
    saved,
    setParts(parts) {
      currentParts = { ...currentParts, ...parts };
    },
    run(code) {
      return vm.runInContext(code, context);
    },
  };
}

/* Date parsing and formatting */
{
  const h = createHarness();
  assert.equal(h.run('parseAlarmDate("2026-12-28").weekday'), 1);
  assert.equal(h.run('parseAlarmDate("2026-02-30")'), null);
  assert.equal(h.run('parseAlarmDate("2026-13-01")'), null);
  assert.equal(h.run('parseAlarmDate("")'), null);
  assert.equal(h.run('formatAlarmDate("2026-12-28")'), 'Mon, December 28, 2026');
  assert.equal(h.run('formatAlarmDate("bad")'), '');
}

/* Sanitising keeps dates for one-time alarms and weekly days for repeating alarms */
{
  const h = createHarness([
    { id: 'a', time: '17:00', label: 'Meeting', days: [], date: '2026-12-28', enabled: true, sound: 'chime' },
    { id: 'b', time: '08:00', label: 'Weekly', days: [1, 3], date: '2026-12-28', enabled: true, sound: 'bell' },
    { id: 'c', time: '09:00', label: 'Bad date', days: [], date: '2026-02-30', enabled: true, sound: 'default' },
    { id: 'd', time: '10:00', label: 'Legacy', days: [], enabled: true, sound: 'default' },
  ]);
  const alarms = JSON.parse(h.run('JSON.stringify(alarms)'));
  assert.equal(alarms[0].date, '2026-12-28');
  assert.deepEqual(alarms[0].days, []);
  assert.equal(alarms[1].date, '');
  assert.deepEqual(alarms[1].days, [1, 3]);
  assert.equal(alarms[2].date, '');
  assert.equal(alarms[3].date, '');
}

/* Repeat summaries */
{
  const h = createHarness([
    { id: 'a', time: '17:00', label: 'Meeting', days: [], date: '2026-12-28', enabled: true, sound: 'chime' },
    { id: 'b', time: '08:00', label: 'Weekly', days: [1, 3], enabled: true, sound: 'bell' },
    { id: 'c', time: '09:00', label: 'Legacy', days: [], enabled: true, sound: 'default' },
  ]);
  assert.equal(h.run('repeatSummary(alarms[0])'), 'Once · Mon, December 28, 2026');
  assert.equal(h.run('repeatSummary(alarms[1])'), 'Mon, Wed');
  assert.equal(h.run('repeatSummary(alarms[2])'), 'Once');
}

/* A dated alarm only fires on its date and time, then disables itself */
{
  const h = createHarness([
    { id: 'meeting', time: '17:00', label: 'Meeting', days: [], date: '2026-12-28', enabled: true, sound: 'chime' },
  ]);

  h.setParts({ year: 2026, month: 12, day: 27, weekday: 0, h: 17, m: 0 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 0);
  assert.equal(JSON.parse(h.run('JSON.stringify(alarms)'))[0].enabled, true);

  h.setParts({ year: 2026, month: 12, day: 28, weekday: 1, h: 16, m: 59 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 0);
  assert.equal(JSON.parse(h.run('JSON.stringify(alarms)'))[0].enabled, true);

  h.setParts({ year: 2026, month: 12, day: 28, weekday: 1, h: 17, m: 0 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 1);
  assert.equal(h.rings[0].title, 'Meeting');
  assert.match(h.rings[0].sub, /17:00 · Once · Mon, December 28, 2026/);
  assert.equal(JSON.parse(h.run('JSON.stringify(alarms)'))[0].enabled, false);

  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 1);
}

/* Missed dated alarms are disabled without ringing */
{
  const h = createHarness([
    { id: 'past', time: '17:00', label: 'Past', days: [], date: '2026-12-28', enabled: true, sound: 'chime' },
  ]);
  h.setParts({ year: 2026, month: 12, day: 28, weekday: 1, h: 17, m: 1 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 0);
  assert.equal(JSON.parse(h.run('JSON.stringify(alarms)'))[0].enabled, false);
}

{
  const h = createHarness([
    { id: 'past', time: '17:00', label: 'Past', days: [], date: '2026-12-27', enabled: true, sound: 'chime' },
  ]);
  h.setParts({ year: 2026, month: 12, day: 28, weekday: 1, h: 9, m: 0 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 0);
  assert.equal(JSON.parse(h.run('JSON.stringify(alarms)'))[0].enabled, false);
}

/* Weekly alarms keep firing on their weekday and stay enabled */
{
  const h = createHarness([
    { id: 'weekly', time: '17:00', label: 'Weekly', days: [1], enabled: true, sound: 'bell' },
  ]);
  h.setParts({ year: 2026, month: 12, day: 28, weekday: 1, h: 17, m: 0 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 1);
  assert.equal(JSON.parse(h.run('JSON.stringify(alarms)'))[0].enabled, true);

  h.setParts({ year: 2026, month: 12, day: 29, weekday: 2, h: 17, m: 0 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 1);
}

/* Legacy one-time alarms (no date, no repeat days) still fire once */
{
  const h = createHarness([
    { id: 'legacy', time: '17:00', label: 'Legacy', days: [], enabled: true, sound: 'default' },
  ]);
  h.setParts({ year: 2026, month: 12, day: 28, weekday: 1, h: 17, m: 0 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 1);
  assert.equal(JSON.parse(h.run('JSON.stringify(alarms)'))[0].enabled, false);
}

/* Expiry helper used when toggling an alarm back on */
{
  const h = createHarness();
  assert.equal(h.run('isDatedAlarmExpired({ date: "2026-12-27", time: "17:00" }, { year: 2026, month: 12, day: 28, h: 17, m: 0 })'), true);
  assert.equal(h.run('isDatedAlarmExpired({ date: "2026-12-28", time: "17:00" }, { year: 2026, month: 12, day: 28, h: 17, m: 0 })'), true);
  assert.equal(h.run('isDatedAlarmExpired({ date: "2026-12-28", time: "17:01" }, { year: 2026, month: 12, day: 28, h: 17, m: 0 })'), false);
  assert.equal(h.run('isDatedAlarmExpired({ date: "2026-12-29", time: "17:00" }, { year: 2026, month: 12, day: 28, h: 17, m: 0 })'), false);
  assert.equal(h.run('isDatedAlarmExpired({ time: "17:00" }, { year: 2026, month: 12, day: 28, h: 17, m: 0 })'), false);
}

/* Catch-up: an alarm that fell due since the previous check still rings */
{
  const h = createHarness([
    { id: 'weekly', time: '17:00', label: 'Weekly', days: [1], enabled: true, sound: 'bell' },
  ]);
  h.setParts({ year: 2026, month: 12, day: 28, weekday: 1, h: 16, m: 58 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 0);

  h.setParts({ h: 17, m: 3 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 1);
  assert.equal(h.rings[0].title, 'Weekly');

  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 1);
}

{
  const h = createHarness([
    { id: 'dated', time: '17:00', label: 'Dated', days: [], date: '2026-12-28', enabled: true, sound: 'chime' },
  ]);
  h.setParts({ year: 2026, month: 12, day: 28, weekday: 1, h: 16, m: 58 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 0);

  h.setParts({ h: 17, m: 5 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 1);
  assert.equal(JSON.parse(h.run('JSON.stringify(alarms)'))[0].enabled, false);
}

{
  const h = createHarness([
    { id: 'weekly', time: '17:00', label: 'Weekly', days: [1], enabled: true, sound: 'bell' },
  ]);
  h.setParts({ year: 2026, month: 12, day: 28, weekday: 1, h: 16, m: 0 });
  h.run('checkAlarms(getLiveParts())');
  h.setParts({ h: 17, m: 30 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 0);
  assert.equal(JSON.parse(h.run('JSON.stringify(alarms)'))[0].enabled, true);

  h.setParts({ year: 2027, month: 1, day: 4, weekday: 1, h: 17, m: 0 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 1);
}

{
  const h = createHarness([
    { id: 'dated', time: '23:59', label: 'Late', days: [], date: '2026-12-27', enabled: true, sound: 'chime' },
    { id: 'weekly', time: '23:59', label: 'Sunday late', days: [0], enabled: true, sound: 'bell' },
  ]);
  h.setParts({ year: 2026, month: 12, day: 27, weekday: 0, h: 23, m: 58 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 0);

  h.setParts({ year: 2026, month: 12, day: 28, weekday: 1, h: 0, m: 5 });
  h.run('checkAlarms(getLiveParts())');
  assert.equal(h.rings.length, 2);
  assert.deepEqual(h.rings.map((ring) => ring.title).sort(), ['Late', 'Sunday late']);
  const alarms = JSON.parse(h.run('JSON.stringify(alarms)'));
  assert.equal(alarms.find((alarm) => alarm.id === 'dated').enabled, false);
  assert.equal(alarms.find((alarm) => alarm.id === 'weekly').enabled, true);
}

/* Snoozes are persisted and ring once when due */
{
  const h = createHarness([], [
    { id: 's1', kind: 'alarm', title: 'Wake up', sub: '07:00 · Once', sound: 'bell', dueAt: 1000 },
    { id: 'bad', kind: 'alarm', title: 'Bad', sound: 'nope', dueAt: 'later' },
  ]);
  assert.equal(JSON.parse(h.run('JSON.stringify(snoozes)')).length, 1);
  h.run('checkSnoozes(999)');
  assert.equal(h.rings.length, 0);
  h.run('checkSnoozes(1000)');
  assert.equal(h.rings.length, 1);
  assert.equal(h.rings[0].title, 'Wake up');
  assert.equal(h.rings[0].sub, '07:00 · Once · snoozed');
  assert.equal(h.rings[0].sound, 'bell');
  assert.equal(JSON.parse(h.run('JSON.stringify(snoozes)')).length, 0);
  assert.ok(h.saved.some((entry) => entry.key === 'vbclock.snoozes.v1' && entry.value.length === 0));
  h.run('checkSnoozes(2000)');
  assert.equal(h.rings.length, 1);
}

/* Next wake-up scheduling for the native shells */
{
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8');
  const context = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: {
      hidden: false,
      documentElement: { dataset: {}, style: { setProperty: () => {} }, classList: { toggle: () => {} } },
      addEventListener: () => {},
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    window: {},
  };
  vm.createContext(context);
  for (const file of ['app/js/data.js', 'app/js/clock.js', 'app/js/alarms.js', 'app/js/timer.js', 'app/js/desktop.js']) {
    vm.runInContext(read(file), context, { filename: file });
  }
  const run = (code) => vm.runInContext(code, context);

  run("settings.timeZone = 'UTC'; alarms = []; snoozes = []; timer.running = false;");
  const monday1600 = Date.UTC(2026, 11, 28, 16, 0, 0);
  const monday1700 = Date.UTC(2026, 11, 28, 17, 0, 0);
  const nextMonday1700 = Date.UTC(2027, 0, 4, 17, 0, 0);

  run("alarms = [{ id: 'w', time: '17:00', label: 'Weekly', days: [1], date: '', enabled: true, sound: 'default' }];");
  assert.equal(run(`computeNextWakeAt(${monday1600})`), monday1700);
  assert.equal(run(`computeNextWakeAt(${monday1700 + 30 * 60000})`), nextMonday1700);

  run("alarms = [{ id: 'd', time: '17:00', label: 'Dated', days: [], date: '2026-12-28', enabled: true, sound: 'default' }];");
  assert.equal(run(`computeNextWakeAt(${monday1600})`), monday1700);
  assert.equal(run(`computeNextWakeAt(${monday1700 + 30 * 60000})`), 0);

  run("alarms = [{ id: 'l', time: '17:00', label: 'Legacy', days: [], date: '', enabled: true, sound: 'default' }];");
  assert.equal(run(`computeNextWakeAt(${monday1600})`), monday1700);
  assert.equal(run(`computeNextWakeAt(${monday1700 + 30 * 60000})`), monday1700 + 86400000);

  run("alarms = [{ id: 'off', time: '17:00', label: 'Off', days: [1], date: '', enabled: false, sound: 'default' }];");
  assert.equal(run(`computeNextWakeAt(${monday1600})`), 0);

  run("settings.timeZone = 'America/New_York'; alarms = [{ id: 'ny', time: '17:00', label: 'NY', days: [], date: '2026-12-28', enabled: true, sound: 'default' }];");
  assert.equal(run(`computeNextWakeAt(${monday1600})`), Date.UTC(2026, 11, 28, 22, 0, 0));
  assert.equal(run("zonedTimeToUtc(2026, 7, 1, 12, 0, 'America/New_York')"), Date.UTC(2026, 6, 1, 16, 0, 0));

  run("settings.timeZone = 'custom'; settings.utcOffset = 2; alarms = [{ id: 'c', time: '17:00', label: 'Custom', days: [], date: '2026-12-28', enabled: true, sound: 'default' }];");
  assert.equal(run(`computeNextWakeAt(${Date.UTC(2026, 11, 28, 14, 0, 0)})`), Date.UTC(2026, 11, 28, 15, 0, 0));

  run("settings.timeZone = 'UTC'; alarms = []; snoozes = [{ id: 's', dueAt: " + (monday1600 + 5000) + " }]; timer.running = true; timer.endAt = " + (monday1600 + 2000) + ";");
  assert.equal(run(`computeNextWakeAt(${monday1600})`), monday1600 + 2000);
  run('timer.running = false;');
  assert.equal(run(`computeNextWakeAt(${monday1600})`), monday1600 + 5000);
}

console.log('Alarm tests passed.');
