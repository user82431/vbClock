/* Pure update-check helpers for the vbClock Electron shell. */

'use strict';

const https = require('node:https');

const API_URL = 'https://api.github.com/repos/user82431/vbClock/releases/latest';
const RELEASE_TAG_PAGE = 'https://github.com/user82431/vbClock/releases/tag/';
const RELEASE_LATEST_PAGE = 'https://github.com/user82431/vbClock/releases/latest';
const MAX_API_BYTES = 512 * 1024;

function parseVersion(text) {
  const match = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:\.(\d{1,6}))?$/.exec(String(text || '').trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function formatVersion(parts) {
  return parts.join('.');
}

function compareVersions(left, right) {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] < right[index]) return -1;
    if (left[index] > right[index]) return 1;
  }
  return 0;
}

function parseReleaseTag(tag) {
  if (typeof tag !== 'string') return null;
  const match = /^v(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(tag.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/**
 * Compare a GitHub release payload with the running version. Only stable
 * vX.Y.Z releases are accepted; everything else is rejected.
 */
function evaluateRelease(release, currentVersion) {
  const current = parseVersion(currentVersion);
  if (!current) {
    throw new Error('The installed vbClock version is not valid.');
  }
  if (!release || typeof release !== 'object') {
    throw new Error('GitHub returned an invalid release description.');
  }
  if (release.draft === true || release.prerelease === true) {
    throw new Error('The latest GitHub release is not a published stable release.');
  }
  const latest = parseReleaseTag(release.tag_name);
  if (!latest) {
    throw new Error('The latest GitHub release does not have a valid vX.Y.Z tag.');
  }

  const currentText = formatVersion(current);
  const latestText = formatVersion(latest);
  if (compareVersions(latest, current) <= 0) {
    return {
      state: 'up-to-date',
      currentVersion: currentText,
      latestVersion: currentText,
      releaseUrl: RELEASE_TAG_PAGE + 'v' + currentText,
    };
  }
  return {
    state: 'available',
    currentVersion: currentText,
    latestVersion: latestText,
    releaseUrl: RELEASE_TAG_PAGE + 'v' + latestText,
  };
}

function fetchLatestRelease(options = {}) {
  const timeoutMs = Number.isFinite(Number(options.timeoutMs)) ? Number(options.timeoutMs) : 15000;
  const request = typeof options.request === 'function' ? options.request : https.get;
  const currentVersion = typeof options.currentVersion === 'string' && options.currentVersion
    ? options.currentVersion
    : '0.0.0';

  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      callback(value);
    };

    let req;
    try {
      req = request(API_URL, {
        headers: {
          'User-Agent': `vbClock/${currentVersion}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
      }, (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          const error = new Error(`GitHub returned HTTP ${res.statusCode}.`);
          error.statusCode = res.statusCode;
          finish(reject, error);
          return;
        }
        let total = 0;
        const chunks = [];
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > MAX_API_BYTES) {
            if (typeof res.destroy === 'function') res.destroy();
            finish(reject, new Error('The GitHub release response was too large.'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            finish(resolve, JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            finish(reject, new Error('GitHub returned invalid JSON.'));
          }
        });
        res.on('error', (error) => finish(reject, error));
      });
    } catch (error) {
      finish(reject, error);
      return;
    }

    if (req && typeof req.on === 'function') {
      req.on('error', (error) => finish(reject, error));
    }

    if (!settled) {
      timer = setTimeout(() => {
        if (req && typeof req.destroy === 'function') req.destroy();
        finish(reject, Object.assign(new Error('The update server did not respond in time.'), { code: 'ETIMEDOUT' }));
      }, timeoutMs);
    }
  });
}

function describeUpdateError(error) {
  if (!error) return 'Update check failed.';
  if (error.statusCode === 403) {
    return 'GitHub rejected the update request (HTTP 403). The unauthenticated rate limit may have been reached; try again later.';
  }
  if (error.statusCode === 404) {
    return 'No published vbClock release was found on GitHub.';
  }
  if (typeof error.statusCode === 'number') {
    return `The update server returned HTTP ${error.statusCode}.`;
  }
  if (error.code === 'ENOTFOUND' || error.code === 'ECONNREFUSED' || error.code === 'EAI_AGAIN') {
    return 'Could not connect to GitHub to check for updates.';
  }
  if (error.code === 'ETIMEDOUT' || /timed? ?out/i.test(String(error.message))) {
    return 'The update server did not respond in time.';
  }
  return error.message ? `Update check failed: ${error.message}` : 'Update check failed.';
}

module.exports = {
  API_URL,
  RELEASE_TAG_PAGE,
  RELEASE_LATEST_PAGE,
  MAX_API_BYTES,
  parseVersion,
  formatVersion,
  compareVersions,
  parseReleaseTag,
  evaluateRelease,
  fetchLatestRelease,
  describeUpdateError,
};
