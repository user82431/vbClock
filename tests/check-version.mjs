#!/usr/bin/env node
/* Verifies that every version declaration and packaging target stays in sync. */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/g, '\n');

const version = read('VERSION').trim();
assert.match(version, /^\d+\.\d+\.\d+$/, 'VERSION must be major.minor.patch');
const assemblyVersion = `${version}.0`;

const assemblyInfo = read('src/AssemblyInfo.cs');
assert.ok(
  assemblyInfo.includes(`[assembly: AssemblyVersion("${assemblyVersion}")]`),
  `src/AssemblyInfo.cs AssemblyVersion must be ${assemblyVersion}`,
);
assert.ok(
  assemblyInfo.includes(`[assembly: AssemblyFileVersion("${assemblyVersion}")]`),
  `src/AssemblyInfo.cs AssemblyFileVersion must be ${assemblyVersion}`,
);

const manifest = read('src/app.manifest');
assert.ok(
  manifest.includes(`<assemblyIdentity version="${assemblyVersion}" name="vbClock.app" />`),
  `src/app.manifest identity must be ${assemblyVersion}`,
);

const msixManifest = read('packaging/msix/AppxManifest.xml');
assert.ok(
  msixManifest.includes(`Version="${assemblyVersion}"`),
  `packaging/msix/AppxManifest.xml Identity Version must be ${assemblyVersion}`,
);
assert.ok(
  msixManifest.includes('ProcessorArchitecture="x64"'),
  'packaging/msix/AppxManifest.xml must target x64',
);
assert.ok(
  msixManifest.includes('EntryPoint="Windows.FullTrustApplication"'),
  'packaging/msix/AppxManifest.xml must use the full-trust Win32 entry point',
);
assert.ok(
  msixManifest.includes('Name="runFullTrust"'),
  'packaging/msix/AppxManifest.xml must declare the runFullTrust capability',
);

const linuxPackage = JSON.parse(read('linux/package.json'));
const lockfile = JSON.parse(read('linux/package-lock.json'));
assert.equal(linuxPackage.version, version, 'linux/package.json version must match VERSION');
assert.equal(lockfile.version, version, 'linux/package-lock.json version must match VERSION');
assert.equal(lockfile.packages[''].version, version, 'linux/package-lock.json root package version must match VERSION');

for (const dependency of ['electron', 'electron-builder']) {
  const range = linuxPackage.devDependencies[dependency];
  assert.match(range, /^\d+\.\d+\.\d+$/, `${dependency} must be pinned to an exact version`);
}

const linuxBuild = linuxPackage.build;
assert.equal(linuxBuild.productName, 'vbClock');
assert.equal(linuxBuild.appId, 'com.user82431.vbclock');
assert.equal(linuxPackage.desktopName, 'vbClock.desktop');
assert.equal(linuxBuild.linux.executableName, 'vbclock');
assert.equal(linuxBuild.linux.syncDesktopName, true);
const targets = linuxBuild.linux.target.map((entry) => entry.target).sort();
assert.deepEqual(targets, ['AppImage', 'deb', 'rpm'], 'Linux targets must be deb, rpm and AppImage');
assert.equal(linuxBuild.deb.artifactName, 'vbClock-${version}-amd64.${ext}');
assert.equal(linuxBuild.rpm.artifactName, 'vbClock-${version}-x86_64.${ext}');
assert.equal(linuxBuild.appImage.artifactName, 'vbClock-${version}-x86_64.${ext}');

const installer = read('packaging/windows/vbClock.iss');
assert.ok(installer.includes(`#define MyAppVersion "${version}"`), 'vbClock.iss default MyAppVersion must match VERSION');
assert.ok(installer.includes('OutputBaseFilename=vbClock-Setup'), 'Windows installer output name must be vbClock-Setup');
assert.ok(installer.includes('Check: IsAutoUpdateRelaunch'), 'vbClock.iss must relaunch after a silent auto-update');
assert.ok(installer.includes("GetEnv('VBCLOCK_AUTOUPDATE') = '1'"), 'vbClock.iss must gate the auto-update relaunch');

const indexHtml = read('app/index.html');
assert.ok(indexHtml.includes('<script src="js/updater.js"></script>'), 'app/index.html must load the updater UI');
assert.ok(indexHtml.includes('<script src="js/desktop.js"></script>'), 'app/index.html must load the desktop bridge');
const updaterJs = read('app/js/updater.js');
assert.ok(updaterJs.includes('vbclock:update'), 'app/js/updater.js must use the update bridge');
const desktopJs = read('app/js/desktop.js');
assert.ok(desktopJs.includes('vbclock:schedule'), 'desktop.js must report alarm/timer schedules to the shell');
assert.ok(desktopJs.includes('vbclock:ring'), 'desktop.js must notify the shell when an alarm/timer rings');
assert.ok(desktopJs.includes('startWithSystem'), 'desktop.js must support the startup setting');
const nativeUpdater = read('src/Updater.cs');
assert.ok(
  nativeUpdater.includes('https://api.github.com/repos/user82431/vbClock/releases/latest'),
  'src/Updater.cs must check the public vbClock latest release endpoint',
);
assert.ok(nativeUpdater.includes('SHA256SUMS.txt'), 'src/Updater.cs must verify release checksums');
const linuxUpdater = read('linux/lib/updater.js');
assert.ok(linuxUpdater.includes('releases/latest'), 'linux/lib/updater.js must check for releases');

const notes = read('.github/RELEASE_NOTES_v2.1.md');
assert.ok(!/v1\.zip/i.test(notes), 'release notes must not reference the v1 ZIP');
assert.ok(notes.includes(`vbClock ${version}`), 'release notes must mention the current version');

console.log(`Version checks passed for vbClock ${version} (assembly ${assemblyVersion}).`);

