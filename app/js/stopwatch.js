/* vbClock - stopwatch with laps */

'use strict';

let swRunning = false;
let swStartAt = 0;
let swElapsed = 0;
let swLaps = [];
let swRaf = 0;

function formatStopwatch(ms) {
  const total = Math.max(0, Math.floor(ms));
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const hundredths = Math.floor((total % 1000) / 10);
  return `${pad(minutes)}:${pad(seconds)}.${pad(hundredths)}`;
}

function stopwatchNow(now) {
  return swElapsed + (swRunning ? (now - swStartAt) : 0);
}

function renderStopwatchDisplay() {
  const timeEl = $('#stopwatchTime');
  if (!timeEl) return;
  timeEl.textContent = formatStopwatch(stopwatchNow(Date.now()));
}

function stopStopwatchLoop() {
  if (swRaf) {
    cancelAnimationFrame(swRaf);
    swRaf = 0;
  }
}

function startStopwatchLoop() {
  stopStopwatchLoop();
  if (!swRunning || document.hidden) return;
  const tick = () => {
    if (!swRunning || document.hidden) { swRaf = 0; return; }
    renderStopwatchDisplay();
    swRaf = requestAnimationFrame(tick);
  };
  swRaf = requestAnimationFrame(tick);
}

function renderStopwatchControls() {
  const timeEl = $('#stopwatchTime');
  if (!timeEl) return;
  renderStopwatchDisplay();
  $('#stopwatchSub').textContent = swRunning ? 'Running' : (swElapsed > 0 ? 'Paused' : 'Ready');
  $('#swStart').textContent = swRunning ? 'Pause' : (swElapsed > 0 ? 'Resume' : 'Start');
  $('#swLap').disabled = !swRunning;
  $('#swReset').disabled = swRunning || (swElapsed === 0 && swLaps.length === 0);
  $('#swCopy').disabled = swElapsed === 0 && swLaps.length === 0;
  const count = $('#lapCount');
  if (count) count.textContent = swLaps.length ? `${swLaps.length} lap${swLaps.length === 1 ? '' : 's'}` : '';
}

function renderStopwatch() {
  if (!$('#stopwatchTime')) return;
  renderStopwatchControls();
  renderLaps();
  if (swRunning) startStopwatchLoop(); else stopStopwatchLoop();
}

function lapRow(n, lap) {
  const row = h('div', 'lap-item');
  row.append(h('span', 'lap-name', `Lap ${n}`));
  row.append(h('span', 'lap-split', `+${formatStopwatch(lap.split)}`));
  row.append(h('span', 'lap-total', formatStopwatch(lap.total)));
  return row;
}

function renderLaps() {
  const list = $('#lapList');
  if (!list) return;
  list.textContent = '';
  if (!swLaps.length) {
    list.append(h('div', 'empty-state', 'No laps yet.'));
    return;
  }
  const frag = document.createDocumentFragment();
  for (let i = swLaps.length - 1; i >= 0; i--) frag.append(lapRow(i + 1, swLaps[i]));
  list.append(frag);
}

function tickStopwatch(now) {
  if (!swRunning) return;
  if (!document.hidden) {
    // RAF loop handles smooth updates while visible.
    if (!swRaf) startStopwatchLoop();
    return;
  }
  const timeEl = $('#stopwatchTime');
  if (timeEl) timeEl.textContent = formatStopwatch(stopwatchNow(now));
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
  // Insert just the new row so a long lap list never reflows or loses its scroll position.
  const list = $('#lapList');
  if (list) {
    const empty = list.querySelector('.empty-state');
    if (empty) empty.remove();
    list.prepend(lapRow(swLaps.length, swLaps[swLaps.length - 1]));
    list.scrollTop = 0;
  }
  renderStopwatchControls();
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
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopStopwatchLoop();
    else if (swRunning) startStopwatchLoop();
  });
  renderStopwatch();
}
