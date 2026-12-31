# vbClock

**vbClock** is a minimal, fully customizable desktop clock app — inspired by the
simplicity of the Windows Clock, but built to let you make practically
everything your own. It is a **desktop app**, not a website.

- **Windows:** native C# WinForms shell hosting Microsoft Edge WebView2.
- **Linux:** Electron shell that shares the same `app/` user interface.
- **UI:** plain local HTML/CSS/JS, bundled Lexend fonts and Web Audio. The UI
  makes no external network calls and has no runtime npm dependencies. Only the
  optional update checker contacts GitHub Releases; no telemetry is sent.

## Screenshots

| Light mode | Dark mode |
|---|---|
| ![vbClock clock in light mode](docs/screenshots/clock-light.png) | ![vbClock clock in dark mode](docs/screenshots/clock-dark.png) |

| Alarms | Stopwatch |
|---|---|
| ![vbClock alarm form and list](docs/screenshots/alarms.png) | ![vbClock stopwatch with laps](docs/screenshots/stopwatch.png) |

| Timer | Quick timers | Settings (dark) |
|---|---|---|
| ![vbClock countdown timer](docs/screenshots/timer.png) | ![vbClock labeled quick timers](docs/screenshots/quick-timers.png) | ![vbClock settings in dark mode](docs/screenshots/settings-dark.png) |

## Features

- **Analog clock** — clean, readable face with customizable hands, numerals, ticks, ring, size, and second-hand behavior.
- **Country / time zone clock** — follow local time, pick from curated world time zones, or set a custom UTC offset.
- **Digital time & date** — optional digital readout with 12/24-hour format and date display.
- **Alarms** - create one-time alarms for a specific date or weekly alarms with repeat days, labels, per-alarm sounds, snooze, edit any existing alarm, and a ringing overlay. Optional custom alarm audio, snooze limits, gradual volume fade-in and a math dismiss challenge help with heavy sleeping.
- **Timer** - countdown timer with presets, progress ring, pause/resume/reset, and completion alert.
- **Multiple quick timers** - run parallel labeled timers (`+30s`, `+1m`, `+5m`, `+10m`) with pause, restart and remove.
- **Stopwatch** - start/pause/resume, lap splits, reset and copy results; the four control buttons stay fixed while laps scroll in their own list.
- **Bedside mode** - dimmed full-screen clock showing the time, date and next alarm; exit with Escape or the on-screen button.
- **Tray and background mode** - closing the window keeps vbClock in the system tray/notification area so alarms and timers can still ring; the tray menu can open or quit the app.
- **Start with system** - optional setting to launch vbClock at sign-in/startup and keep it ready in the tray.
- **Low-overhead background mode** - when hidden, vbClock pauses clock rendering and uses native wake scheduling so alarms/timers still fire without keeping the UI busy.
- **Settings** — customize practically everything:
  - Appearance: light/dark theme, accent color, background, font, corner roundness, density, reduced motion
  - Clock face: time zone, custom UTC offset, clock size, hand style, numerals, ticks, outer ring, seconds/smooth sweep, 24-hour time, digital/date toggles, second-hand color, audible ticking
  - Alarms & sound: default alarm sound, custom audio file, volume, gradual fade-in, snooze length/limit, dismiss challenge
  - Timer: default length, timer sound
  - Background & startup: start with system
  - Updates: automatic update checks, manual check, install status
  - Data: export/import backup, reset all
- **Automatic updates** — checks GitHub Releases at startup. On Windows, a newer stable release is downloaded, SHA-256 verified, installed silently and relaunched automatically. Linux shows available updates and opens the release download page.
- **Light by default, dark optional** — light mode is the regular experience; dark mode is one click away.
- **Lexend by default** — the app uses the bundled Lexend font for a clean, modern look.

## Install

Download the latest release (**v2.3.0**) from the public **Releases** page:
https://github.com/user82431/vbClock/releases

| Platform | Package | Notes |
|---|---|---|
| Windows 10 (1903+) / 11, x64 | `vbClock-Setup.exe` | Per-user install under `%LOCALAPPDATA%\Programs\vbClock`; no admin rights needed. Installs the WebView2 Runtime from the bundled official Microsoft installer if it is missing. Includes the built-in updater. |
| Ubuntu / Debian, amd64 | `vbClock-<version>-amd64.deb` | Installs `/opt/vbClock/vbclock`, desktop entry and icons. |
| Fedora / RPM-based, x86_64 | `vbClock-<version>-x86_64.rpm` | Installs `/opt/vbClock/vbclock`, desktop entry and icons. |
| Linux, x86_64 | `vbClock-<version>-x86_64.AppImage` | Portable; run `chmod +x vbClock-<version>-x86_64.AppImage` once, then launch it. |

`SHA256SUMS.txt` on each release lists the digest of every asset.

### Updates

vbClock scans the public GitHub Releases feed once at startup when
**Settings → Updates → Automatic updates** is enabled (the default). On
Windows, if a newer stable `vX.Y.Z` release exists, the app downloads
`vbClock-Setup.exe` and `SHA256SUMS.txt` over HTTPS, verifies the installer's
SHA-256 digest and product version, runs it silently while preserving
`%LOCALAPPDATA%\vbClock`, and relaunches the new version. On Linux the check
reports that an update is available and **Open download page** opens the release
in your browser; install the new package with your package manager or replace
the AppImage.

You can turn automatic checks off or click **Check for updates** in
**Settings → Updates** at any time. The updater only connects to `api.github.com`
and GitHub release downloads; no telemetry is sent. Verified Windows downloads
and `update-status.json` are kept under `%LOCALAPPDATA%\vbClock\updates`.

- **Alarms and timers ring while vbClock is running, including when it is minimized to the tray/notification area.** Closing the window hides it to the tray; use the tray menu to quit completely.
- The Windows installer is not code-signed, so SmartScreen may warn before running it. Verify the SHA-256 against `SHA256SUMS.txt`, or clear the download flag with `Unblock-File -LiteralPath "$env:USERPROFILE\Downloads\vbClock-Setup.exe"` before running it.
- Uninstalling removes the program, shortcuts and registration but keeps your
  settings and alarms.
- The v1 release (`vbClock v1`, `vbClock-v1-win-x64.zip`) is left untouched for
  existing users. The v2 Windows installer preserves `%LOCALAPPDATA%\vbClock`, so
  v1 settings carry over; you can delete the old extracted v1 ZIP folder.

## Data locations

| Platform | Settings and alarms | Window state |
|---|---|---|
| Windows | `%LOCALAPPDATA%\vbClock\WebView2` (WebView2 local storage) | `%LOCALAPPDATA%\vbClock\window.ini` |
| Linux / Electron | `~/.config/vbClock` (Chromium local storage) | `~/.config/vbClock/window-state.json` |

Settings → **Your data** can export and import `vbclock-backup.json`. Built-in
alarm and timer sounds are generated with Web Audio; an optional custom alarm
audio file is stored locally in IndexedDB (`vbclock-audio`), never uploaded.

## Build from source

### Prerequisites

- **All platforms:** Git and Node.js 22 or newer (used for version checks and
  the Electron tooling). The current Linux lockfile was generated with Node 26
  and npm 11.
- **Windows:** PowerShell 7, the pinned Roslyn 4.14.0 C# compiler (downloaded
  and SHA-512 verified by `build.ps1` for deterministic builds) and
  [Inno Setup 6.7.4](https://jrsoftware.org/isdl.php). The build scripts also
  download the pinned WebView2 SDK (SHA-512 verified) and Microsoft's official
  WebView2 Evergreen Standalone Installer (x64; Authenticode and SHA-256
  verified) on first use.
- **Linux packaging:** Node.js, npm, `rpm`, `fakeroot`, `dpkg`, and the usual
  Electron build libraries. `.github/workflows/release.yml` installs them on
  Ubuntu 22.04.

### Version

The application version lives in [`VERSION`](VERSION). The version must stay in
sync with `src/AssemblyInfo.cs`, `src/app.manifest`, `linux/package.json` and
`linux/package-lock.json`. Check it with:

```powershell
node .\tests\check-version.mjs
```

### Windows

```powershell
# Compile vbClock.exe and the WebView2 DLLs into the repository root
pwsh -NoProfile -File .\build.ps1

# Run the compiled app without packaging
.\vbClock.exe

# Smoke test the UI and exit (0 = pass)
.\vbClock.exe --smoke-test --user-data-dir="$env:TEMP\vbclock-smoke" --smoke-report="$env:TEMP\vbclock-smoke.json"

# Run without contacting GitHub Releases for updates
.\vbClock.exe --no-update

# Build dist\vbClock-Setup.exe (Inno Setup 6.7.4 must be installed)
pwsh -NoProfile -File .\packaging\windows\build-installer.ps1

# End-to-end installer test: install, verify, launch, smoke test, reinstall, uninstall, data preservation
pwsh -NoProfile -File .\packaging\windows\test-installer.ps1

# Build dist\vbClock-<version>-x64.msix (Windows 10/11 SDK makeappx.exe required)
pwsh -NoProfile -File .\packaging\msix\build-msix.ps1

# Verify the MSIX: unpack, check the manifest and payload, then smoke test the packaged app
pwsh -NoProfile -File .\packaging\msix\test-msix.ps1
```

The MSIX is a full-trust (`runFullTrust`) x64 Win32 package for Windows 10
version 1903 (10.0.18362) or later. It contains the same runtime payload as the
installer minus the WebView2 Runtime bootstrapper: `vbClock.exe`, the WebView2
SDK DLLs, `app\`, `licenses\`, `LICENSE`, `README.md`,
`THIRD-PARTY-NOTICES.md` and the logos in `packaging\msix\Assets\`. vbClock
keeps its settings and WebView2 data under `%LOCALAPPDATA%\vbClock`, not in the
package folder, so it works from the read-only WindowsApps install location. The
MSIX relies on the WebView2 Runtime included with Windows 10/11; unlike the
Inno installer it does not run a runtime bootstrapper.

For a Microsoft Store submission, build with the app identity reserved in
Partner Center (`Product management > App identity`):

```powershell
pwsh -NoProfile -File .\packaging\msix\build-msix.ps1 -Store `
  -IdentityName '<PublisherName>.vbClock' `
  -Publisher 'CN=<publisher from Partner Center>'
```

`-Store` requires `-IdentityName` and `-Publisher`, rejects a major version of 0
and a non-zero revision, and the Store signs the uploaded `.msix` during
certification. The manifest defaults (`user82431.vbClock`, `CN=user82431`, and
the version from `VERSION` with `.0` appended) are placeholders for local
builds. For local sideloading, sign with a trusted code-signing certificate
using `-PfxPath` / `-PfxPassword` or `-CertificateThumbprint`; the certificate
subject must match the manifest `Publisher`, and the certificate must be trusted
(including its root) on the test machine. The MSIX logo assets are generated by
`packaging\msix\make-assets.ps1` and checked in. `-MakeAppxPath` and
`-SignToolPath` can point at SDK tools that are not on `PATH` or in a standard
Windows Kits folder.

The installer build verifies `packaging/windows/runtime.lock.json`. Microsoft
periodically refreshes the Evergreen standalone installer; if its hash changes,
review the new Microsoft-signed download and re-record the lock:

```powershell
pwsh -NoProfile -File .\packaging\windows\build-installer.ps1 -UpdateRuntimeLock
```

The test script refuses to run if vbClock is already registered for the current
Windows user. It installs into a temporary directory and uses temporary
user-data directories so it does not modify your real settings.

### Linux

The Electron shell lives in [`linux/`](linux) and loads the shared `app/` folder.

```bash
cd linux
npm ci
npm test                      # security and update-helper tests
npm start                     # development run (needs a display)
npm run smoke -- --no-sandbox --user-data-dir=/tmp/vbclock-smoke --smoke-report=/tmp/vbclock-smoke.json
npm run dist:linux            # builds dist/linux/*.deb, *.rpm and *.AppImage
```

`electron-builder` writes packages to `dist/linux/`:

- `vbClock-<version>-amd64.deb`
- `vbClock-<version>-x86_64.rpm`
- `vbClock-<version>-x86_64.AppImage`

On a Linux machine, the package tests can be run directly:

```bash
bash packaging/linux/test-deb.sh dist/linux/vbClock-2.3.0-amd64.deb 2.3.0
bash packaging/linux/test-appimage.sh dist/linux/vbClock-2.3.0-x86_64.AppImage
bash packaging/linux/test-containers.sh 2.3.0   # needs Docker; Ubuntu 24.04 + Fedora 42 containers
```

The Electron shell serves `app/` through a privileged `app://vbclock` scheme,
keeps `contextIsolation` on and `nodeIntegration` off, enables the renderer
sandbox, denies permission requests, blocks navigation away from the app, opens
only `http(s)` links in the system browser, keeps the app alive in the tray when
closed, and uses native wake scheduling so alarms and timers can ring while the
window is hidden.

## CI and release

[`.github/workflows/release.yml`](.github/workflows/release.yml) runs on:

- **`workflow_dispatch`** — builds and tests everything and uploads artifacts
  without creating a release (dry run).
- **Tag push `v*`** - additionally verifies that the tag matches `VERSION`,
  refuses to overwrite an existing release, generates `SHA256SUMS.txt` and
  publishes **vbClock v2.3.0** for tag `v2.3.0` with:
  `vbClock-Setup.exe`, `vbClock-2.3.0-amd64.deb`, `vbClock-2.3.0-x86_64.rpm`,
  `vbClock-2.3.0-x86_64.AppImage` and `SHA256SUMS.txt`. The earlier `v2.0.0`
  and `v2.1.0` releases stay available unchanged.

Jobs:

1. **Version and configuration checks** - `tests/check-version.mjs` and `tests/alarms.test.mjs`.
2. **Windows** — builds the app and installer, verifies the WebView2 runtime
   signature/hash, installs, launches normally, runs the UI smoke test,
   reinstalls, uninstalls and checks data preservation.
3. **Linux build** — `npm ci`, security helper tests, Electron syntax checks,
   headless Electron smoke test, then builds `.deb`, `.rpm` and `.AppImage` and
   verifies their contents.
4. **Linux install tests** — installs and removes the `.deb` on Ubuntu 22.04,
   installs/removes the `.deb` in an Ubuntu 24.04 container, installs/removes
   the `.rpm` in a Fedora container, runs the installed app headlessly with
   Xvfb in each environment, and runs the AppImage in extract-and-run mode.
5. **Release** — tag pushes only; publishes assets after all build/test jobs pass.

Release publishing is intentionally gated: never move or delete tag `v1` or
release `vbClock v1`, and never upload the old v1 ZIP as part of a v2 release.

## Project structure

```text
vbClock/
├── app/                         # Shared UI (Windows WebView2 + Linux Electron)
│   ├── fonts/                   # Bundled Lexend font files
│   ├── js/                      # Clock, alarms, timer, settings, sounds, data, updater
│   ├── index.html
│   └── styles.css
├── assets/vbclock.ico           # Windows app/setup icon
├── docs/screenshots/            # Light/dark mode and feature screenshots
├── linux/                       # Electron shell and Linux packaging
│   ├── main.js                  # Window, app:// protocol, IPC, security, smoke test
│   ├── preload.js               # Minimal contextBridge for theme and update state
│   ├── lib/security.js          # Testable URL/path/window-state helpers
│   ├── lib/updater.js           # Release check, version and error helpers
│   ├── test/security.test.js    # node:test security tests
│   ├── test/updater.test.js     # node:test update-check tests
│   ├── icons/                   # Freedesktop PNG icons (16–512 px)
│   ├── package.json
│   └── package-lock.json
├── packaging/
│   ├── windows/                 # Inno Setup script, build/test scripts, runtime lock
│   ├── msix/                    # Store MSIX manifest, build/test scripts, logo assets
│   └── linux/                   # DEB/RPM/AppImage/container test scripts
├── src/                         # Native Windows shell (C# / WebView2)
│   ├── AssemblyInfo.cs
│   ├── MainForm.cs
│   ├── Program.cs
│   ├── Updater.cs               # GitHub release check, SHA-256 verification, silent install
│   └── app.manifest
├── tools/make-icon.ps1          # Generates the .ico and Linux PNG icons
├── tests/check-version.mjs      # Version/config consistency check
├── licenses/                    # Third-party license texts
├── THIRD-PARTY-NOTICES.md
├── VERSION
├── build.ps1                    # Windows app build script
├── LICENSE                      # MIT
└── README.md
```

## License

vbClock is released under the [MIT License](LICENSE). Third-party components
are described in [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md); full license
texts are in [`licenses/`](licenses).


