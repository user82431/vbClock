/* vbClock - stopwatch with laps */

'use strict';

let swRunning = false;
let swStartAt = 0;
let swElapsed = 0;
let swLaps = [];

function formatStopwatch(ms) {
  const total = Math.max(0, ms);
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const hundredths = Math.floor((total % 1000) / 10);
  return `${pad(minutes)}:${pad(seconds)}.${pad(hundredths)}`;
}

function stopwatchNow(now) {
  return swElapsed + (swRunning ? (now - swStartAt) : 0);
}

function renderStopwatch() {
  const timeEl = $('#stopwatchTime');
  if (!timeEl) return;
  const now = Date.now();
  timeEl.textContent = formatStopwatch(stopwatchNow(now));
  $('#stopwatchSub').textContent = swRunning ? 'Running' : (swElapsed > 0 ? 'Paused' : 'Ready');
  $('#swStart').textContent = swRunning ? 'Pause' : (swElapsed > 0 ? 'Resume' : 'Start');
  $('#swLap').disabled = !swRunning;
  $('#swReset').disabled = swRunning || (swElapsed === 0 && swLaps.length === 0);
  $('#swCopy').disabled = swElapsed === 0 && swLaps.length === 0;
  const count = $('#lapCount');
  if (count) count.textContent = swLaps.length ? `${swLaps.length} lap${swLaps.length === 1 ? '' : 's'}` : '';
  renderLaps();
}

function renderLaps() {
  const list = $('#lapList');
  if (!list) return;
  list.textContent = '';
  if (!swLaps.length) {
    list.append(h('div', 'empty-state', 'No laps yet.'));
    return;
  }
  const laps = [...swLaps].reverse();
  laps.forEach((lap, idx) => {
    const row = h('div', 'lap-item');
    const n = swLaps.length - idx;
    row.append(h('span', 'lap-name', `Lap ${n}`));
    row.append(h('span', 'lap-split', `+${formatStopwatch(lap.split)}`));
    row.append(h('span', 'lap-total', formatStopwatch(lap.total)));
    list.append(row);
  });
}

function tickStopwatch(now) {
  if (!swRunning) return;
  const timeEl = $('#stopwatchTime');
  if (timeEl && !document.hidden) timeEl.textContent = formatStopwatch(stopwatchNow(now));
}

function toggleStopwatch() {
  const now = Date.now();
  if (swRunning) {
    swElapsed = stopwatchNow(now);
    swRunning = false;
  } else {
    swStartAt = now;
    swRunning = true;
  }
  renderStopwatch();
}

function lapStopwatch() {
  if (!swRunning) return;
  const now = Date.now();
  const total = stopwatchNow(now);
  const prev = swLaps.length ? swLaps[swLaps.length - 1].total : 0;
  swLaps.push({ total, split: total - prev });
  renderStopwatch();
}

function resetStopwatch() {
  if (swRunning) return;
  swElapsed = 0;
  swStartAt = 0;
  swLaps = [];
  renderStopwatch();
}

function copyStopwatchResults() {
  const total = formatStopwatch(stopwatchNow(Date.now()));
  const lines = [`vbClock stopwatch: ${total}`];
  swLaps.forEach((lap, i) => lines.push(`Lap ${i + 1}: ${formatStopwatch(lap.total)} (+${formatStopwatch(lap.split)})`));
  const text = lines.join('\n');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast('Stopwatch copied.')).catch(() => fallbackCopy(text));
  } else {
    fallbackCopy(text);
  }
}

function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.append(ta);
  ta.select();
  try { document.execCommand('copy'); toast('Stopwatch copied.'); } catch (e) { toast('Could not copy.'); }
  ta.remove();
}

function initStopwatch() {
  if (!$('#stopwatchTime')) return;
  $('#swStart').addEventListener('click', toggleStopwatch);
  $('#swLap').addEventListener('click', lapStopwatch);
  $('#swReset').addEventListener('click', resetStopwatch);
  $('#swCopy').addEventListener('click', copyStopwatchResults);
  renderStopwatch();
}
