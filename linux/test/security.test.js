'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  APP_INDEX_URL,
  isTrustedAppUrl,
  isSafeExternalUrl,
  resolveAppPath,
  getContentType,
  clampWindowBounds,
  isWindowVisibleOnDisplays,
} = require('../lib/security');

test('trusted app URLs are limited to app://vbclock', () => {
  assert.equal(isTrustedAppUrl(APP_INDEX_URL), true);
  assert.equal(isTrustedAppUrl('app://vbclock/'), true);
  assert.equal(isTrustedAppUrl('https://vbclock/index.html'), false);
  assert.equal(isTrustedAppUrl('app://evil/index.html'), false);
  assert.equal(isTrustedAppUrl('file:///etc/passwd'), false);
  assert.equal(isTrustedAppUrl('app://user@vbclock/index.html'), false);
  assert.equal(isTrustedAppUrl('app://vbclock:8080/index.html'), false);
  assert.equal(isTrustedAppUrl(''), false);
  assert.equal(isTrustedAppUrl(null), false);
});

test('external URLs only allow http and https', () => {
  assert.equal(isSafeExternalUrl('https://example.com/path'), true);
  assert.equal(isSafeExternalUrl('http://example.com/'), true);
  assert.equal(isSafeExternalUrl('file:///C:/Windows/System32/cmd.exe'), false);
  assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
  assert.equal(isSafeExternalUrl('ms-msdt:/id'), false);
  assert.equal(isSafeExternalUrl('not a url'), false);
});

test('app requests resolve inside the app root', () => {
  const root = path.resolve('/opt/vbClock/resources/app');
  assert.equal(resolveAppPath(root, 'app://vbclock/index.html'), path.join(root, 'index.html'));
  assert.equal(resolveAppPath(root, 'app://vbclock/'), path.join(root, 'index.html'));
  assert.equal(resolveAppPath(root, 'app://vbclock/js/clock.js'), path.join(root, 'js', 'clock.js'));
  assert.equal(resolveAppPath(root, 'app://vbclock/fonts/Lexend-400.ttf'), path.join(root, 'fonts', 'Lexend-400.ttf'));
});

test('path traversal and foreign origins are rejected', () => {
  const root = path.resolve('/opt/vbClock/resources/app');
  assert.equal(resolveAppPath(root, 'app://vbclock/%2e%2e/%2e%2e/package.json'), null);
  assert.equal(resolveAppPath(root, 'app://vbclock/..%2f..%2fmain.js'), null);
  assert.equal(resolveAppPath(root, 'app://vbclock/%5c..%5cmain.js'), null);
  assert.equal(resolveAppPath(root, 'app://vbclock/js/%00.js'), null);
  assert.equal(resolveAppPath(root, 'app://evil/index.html'), null);
  assert.equal(resolveAppPath(root, 'file:///opt/vbClock/resources/app/index.html'), null);
  assert.equal(resolveAppPath(root, 'app://vbclock/%E0%A4%A'), null);
});

test('content types are explicit and safe', () => {
  assert.equal(getContentType('/x/index.html'), 'text/html; charset=utf-8');
  assert.equal(getContentType('/x/styles.css'), 'text/css; charset=utf-8');
  assert.equal(getContentType('/x/main.js'), 'text/javascript; charset=utf-8');
  assert.equal(getContentType('/x/Lexend-400.ttf'), 'font/ttf');
  assert.equal(getContentType('/x/icon.png'), 'image/png');
  assert.equal(getContentType('/x/unknown.exe'), 'application/octet-stream');
});

test('window bounds are clamped and validated against displays', () => {
  const defaults = { width: 1040, height: 760, minWidth: 760, minHeight: 560 };
  assert.deepEqual(clampWindowBounds({ x: 10, y: 20, width: 100, height: 100, maximized: true }, defaults), {
    x: 10, y: 20, width: 760, height: 560, maximized: true,
  });
  assert.deepEqual(clampWindowBounds({ width: 'oops' }, defaults), {
    x: null, y: null, width: 1040, height: 760, maximized: false,
  });

  const displays = [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }];
  assert.equal(isWindowVisibleOnDisplays({ x: 100, y: 100, width: 800, height: 600 }, displays), true);
  assert.equal(isWindowVisibleOnDisplays({ x: -5000, y: -5000, width: 800, height: 600 }, displays), false);
  assert.equal(isWindowVisibleOnDisplays({ x: 1850, y: 10, width: 800, height: 600 }, displays), false);
});
