'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const {
  API_URL,
  parseVersion,
  formatVersion,
  compareVersions,
  parseReleaseTag,
  evaluateRelease,
  fetchLatestRelease,
  describeUpdateError,
} = require('../lib/updater');

function mockRequest(statusCode, body) {
  const calls = [];
  const request = (url, options, callback) => {
    calls.push({ url, options });
    const req = new EventEmitter();
    req.destroy = () => {};
    process.nextTick(() => {
      const res = new PassThrough();
      res.statusCode = statusCode;
      callback(res);
      res.end(body);
    });
    return req;
  };
  request.calls = calls;
  return request;
}

test('version parsing accepts v-prefixed and four-part versions', () => {
  assert.deepEqual(parseVersion('2.1.0'), [2, 1, 0]);
  assert.deepEqual(parseVersion('v2.1.0'), [2, 1, 0]);
  assert.deepEqual(parseVersion('2.1.0.0'), [2, 1, 0]);
  assert.equal(parseVersion('2.1'), null);
  assert.equal(parseVersion('2.1.0-beta'), null);
  assert.equal(parseVersion(''), null);
  assert.equal(formatVersion([2, 1, 0]), '2.1.0');
});

test('semantic version comparison handles each component', () => {
  assert.equal(compareVersions([2, 1, 0], [2, 1, 0]), 0);
  assert.equal(compareVersions([2, 1, 1], [2, 1, 0]), 1);
  assert.equal(compareVersions([2, 1, 0], [2, 1, 1]), -1);
  assert.equal(compareVersions([2, 2, 0], [2, 1, 9]), 1);
  assert.equal(compareVersions([3, 0, 0], [2, 9, 9]), 1);
});

test('release tags must be stable vX.Y.Z values', () => {
  assert.deepEqual(parseReleaseTag('v2.1.0'), [2, 1, 0]);
  assert.equal(parseReleaseTag('2.1.0'), null);
  assert.equal(parseReleaseTag('v2.1'), null);
  assert.equal(parseReleaseTag('v2.1.0-rc1'), null);
  assert.equal(parseReleaseTag(null), null);
});

test('release evaluation reports updates and rejects unstable releases', () => {
  const newer = evaluateRelease({ tag_name: 'v2.2.0', draft: false, prerelease: false }, '2.1.0');
  assert.deepEqual(newer, {
    state: 'available',
    currentVersion: '2.1.0',
    latestVersion: '2.2.0',
    releaseUrl: 'https://github.com/user82431/vbClock/releases/tag/v2.2.0',
  });

  const same = evaluateRelease({ tag_name: 'v2.1.0', draft: false, prerelease: false }, '2.1.0');
  assert.equal(same.state, 'up-to-date');
  assert.equal(same.latestVersion, '2.1.0');

  const older = evaluateRelease({ tag_name: 'v2.0.0', draft: false, prerelease: false }, '2.1.0');
  assert.equal(older.state, 'up-to-date');

  assert.throws(
    () => evaluateRelease({ tag_name: 'v2.2.0', draft: true, prerelease: false }, '2.1.0'),
    /not a published stable release/,
  );
  assert.throws(
    () => evaluateRelease({ tag_name: 'v2.2.0', draft: false, prerelease: true }, '2.1.0'),
    /not a published stable release/,
  );
  assert.throws(
    () => evaluateRelease({ tag_name: 'nightly', draft: false, prerelease: false }, '2.1.0'),
    /valid vX\.Y\.Z tag/,
  );
});

test('release fetch requests the GitHub API and parses JSON', async () => {
  const request = mockRequest(200, JSON.stringify({ tag_name: 'v2.2.0', draft: false, prerelease: false }));
  const release = await fetchLatestRelease({ currentVersion: '2.1.0', request, timeoutMs: 1000 });
  assert.equal(release.tag_name, 'v2.2.0');
  assert.equal(request.calls.length, 1);
  assert.equal(request.calls[0].url, API_URL);
  assert.equal(request.calls[0].options.headers['User-Agent'], 'vbClock/2.1.0');
  assert.equal(request.calls[0].options.headers.Accept, 'application/vnd.github+json');
});

test('release fetch reports HTTP errors and invalid JSON', async () => {
  await assert.rejects(
    () => fetchLatestRelease({ request: mockRequest(404, '{}'), timeoutMs: 1000 }),
    (error) => error.statusCode === 404,
  );
  await assert.rejects(
    () => fetchLatestRelease({ request: mockRequest(200, 'not json'), timeoutMs: 1000 }),
    /invalid JSON/,
  );
});

test('release fetch times out when the server does not respond', async () => {
  const request = () => {
    const req = new EventEmitter();
    req.destroy = () => {};
    return req;
  };
  await assert.rejects(
    () => fetchLatestRelease({ request, timeoutMs: 25 }),
    /did not respond in time/,
  );
});

test('update errors have friendly descriptions', () => {
  assert.match(describeUpdateError(Object.assign(new Error('x'), { statusCode: 403 })), /HTTP 403/);
  assert.match(describeUpdateError(Object.assign(new Error('x'), { statusCode: 404 })), /No published vbClock release/);
  assert.match(describeUpdateError(Object.assign(new Error('x'), { statusCode: 500 })), /HTTP 500/);
  assert.match(describeUpdateError(Object.assign(new Error('x'), { code: 'ENOTFOUND' })), /Could not connect/);
  assert.match(describeUpdateError(Object.assign(new Error('x'), { code: 'ETIMEDOUT' })), /did not respond in time/);
});
