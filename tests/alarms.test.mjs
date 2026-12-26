#!/usr/bin/env node
/* Verifies one-time dated alarms, weekly alarms and legacy one-time alarms. */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = fs.readFileSync(path.join(root, 'app/js/alarms.js'), 'utf8');

function createHarness(initialAlarms = []) {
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
    loadJSON: () => initialAlarms,
    saveJSON: (key, value) => {
      saved.push(JSON.parse(JSON.stringify(value)));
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

console.log('Alarm tests passed.');
