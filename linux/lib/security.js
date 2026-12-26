/* Pure URL, path and content-type helpers for the vbClock Electron shell. */

'use strict';

const path = require('node:path');

const APP_SCHEME = 'app';
const APP_HOST = 'vbclock';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const APP_INDEX_URL = `${APP_ORIGIN}/index.html`;

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const MIME_TYPES = new Map(Object.entries({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}));

function isTrustedAppUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === `${APP_SCHEME}:` &&
      parsed.hostname === APP_HOST &&
      parsed.port === '' &&
      parsed.username === '' &&
      parsed.password === '';
  } catch {
    return false;
  }
}

function isSafeExternalUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Resolve an app:// request to a file inside appRoot, or null when the URL is
 * untrusted or escapes the application directory.
 */
function resolveAppPath(appRoot, rawUrl) {
  if (typeof appRoot !== 'string' || appRoot.length === 0 || !isTrustedAppUrl(rawUrl)) {
    return null;
  }

  // Inspect the raw path before WHATWG URL parsing collapses dot segments,
  // so encoded ".." segments are rejected instead of silently normalised.
  const rawPath = rawUrl.slice(APP_ORIGIN.length).split(/[?#]/, 1)[0];
  let pathname;
  try {
    pathname = decodeURIComponent(rawPath);
  } catch {
    return null;
  }

  if (pathname.includes('\0') || pathname.includes('\\')) {
    return null;
  }
  if (pathname.split('/').some((segment) => segment === '..')) {
    return null;
  }

  let relative = pathname.replace(/^\/+/, '');
  if (relative === '' || pathname.endsWith('/')) {
    relative += 'index.html';
  }

  const root = path.resolve(appRoot);
  const resolved = path.resolve(root, relative);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    return null;
  }
  return resolved;
}

function getContentType(filePath) {
  const extension = path.extname(String(filePath)).toLowerCase();
  return MIME_TYPES.get(extension) || 'application/octet-stream';
}

function clampWindowBounds(saved, defaults) {
  const fallbackWidth = defaults && Number.isFinite(defaults.width) ? defaults.width : 1040;
  const fallbackHeight = defaults && Number.isFinite(defaults.height) ? defaults.height : 760;
  const minWidth = defaults && Number.isFinite(defaults.minWidth) ? defaults.minWidth : 760;
  const minHeight = defaults && Number.isFinite(defaults.minHeight) ? defaults.minHeight : 560;
  const maxSize = 10000;

  const asSize = (value, fallback, min) => {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(maxSize, Math.max(min, Math.round(number)));
  };

  const width = asSize(saved && saved.width, fallbackWidth, minWidth);
  const height = asSize(saved && saved.height, fallbackHeight, minHeight);
  const x = Number(saved && saved.x);
  const y = Number(saved && saved.y);
  const hasPosition = Number.isFinite(x) && Number.isFinite(y);
  const maximized = Boolean(saved && saved.maximized === true);

  return {
    x: hasPosition ? Math.round(x) : null,
    y: hasPosition ? Math.round(y) : null,
    width,
    height,
    maximized,
  };
}

function isWindowVisibleOnDisplays(bounds, displays) {
  if (!bounds || !Array.isArray(displays)) return false;
  return displays.some((display) => {
    const area = display && display.workArea;
    if (!area) return false;
    const overlapWidth = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const overlapHeight = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    return overlapWidth >= 120 && overlapHeight >= 120;
  });
}

module.exports = {
  APP_SCHEME,
  APP_HOST,
  APP_ORIGIN,
  APP_INDEX_URL,
  CONTENT_SECURITY_POLICY,
  MIME_TYPES,
  isTrustedAppUrl,
  isSafeExternalUrl,
  resolveAppPath,
  getContentType,
  clampWindowBounds,
  isWindowVisibleOnDisplays,
};
