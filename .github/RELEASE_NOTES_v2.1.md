# vbClock v2.1.0

vbClock 2.1.0 adds built-in updates and one-time alarms for a specific date,
and keeps everything from the 2.0.0 cross-platform release.

## What's new in 2.1.0

- **Automatic updater:** vbClock scans GitHub Releases at startup, compares the
  latest stable `vX.Y.Z` release with the installed version, and updates itself
  when needed. On Windows, the app downloads `vbClock-Setup.exe` and
  `SHA256SUMS.txt` over HTTPS, verifies the installer's SHA-256 digest and
  product version, runs the installer silently while preserving your settings
  and alarms, and relaunches the new version. No telemetry is sent.
- **Update controls:** **Settings → Updates** shows the current version and
  update status, has a **Check for updates** button and an **Automatic updates**
  toggle (on by default). On Linux, the check reports available updates and
  **Open download page** opens the release in your browser.
- **One-time alarms for a specific date:** the alarm form now has **Once** and
  **Weekly** modes. Choose **Once**, pick a date and time (for example 5:00 PM
  next Monday), and the alarm fires only on that date. Dated alarms switch
  themselves off after ringing, and past dates cannot be selected or
  re-enabled.
- **Existing alarms keep working:** weekly repeating alarms and older one-time
  alarms without a date are preserved. Older one-time alarms still ring at the
  next matching time and then switch off.
- **Form validation:** the date field defaults to today, past date/time
  combinations are rejected, and Weekly mode requires at least one day.
- **Version 2.1.0:** Windows assembly, manifest and Linux package versions are
  now 2.1.0.

## Downloads

| Platform | Asset | Notes |
|---|---|---|
| Windows 10 (1903+) / 11, x64 | `vbClock-Setup.exe` | Per-user installer, no administrator rights needed. Bundles Microsoft's official WebView2 Evergreen Standalone Installer (x64) so installation works offline. Includes the built-in updater. |
| Ubuntu / Debian, amd64 | `vbClock-2.1.0-amd64.deb` | Installs `/opt/vbClock/vbclock`, a desktop entry and icons. |
| Fedora / RPM-based, x86_64 | `vbClock-2.1.0-x86_64.rpm` | Installs `/opt/vbClock/vbclock`, a desktop entry and icons. |
| Linux, x86_64 | `vbClock-2.1.0-x86_64.AppImage` | Portable; make it executable (`chmod +x`) and run it. |

`SHA256SUMS.txt` lists the SHA-256 digest of every release asset. The Windows
updater uses this same file to verify downloads automatically.

## Included from 2.0.0

- **Windows installer:** standard per-user installation under
  `%LOCALAPPDATA%\Programs\vbClock`, Start Menu shortcut, optional desktop
  shortcut, uninstaller and an offline WebView2 Runtime check/install.
- **Linux support:** a small Electron shell packages the same clock, alarms,
  timer and settings UI for Linux. It uses a secure `app://` protocol, keeps
  Node integration disabled, blocks unexpected navigation and permission
  requests, and keeps timers running while the window is minimised.
- **Security hardening:** URL validation, navigation and web-message
  restrictions, CSP, WebView2 package hash verification and Authenticode +
  SHA-256 verification of the bundled runtime installer.
- **Tests and automation:** unit tests for the Electron security helpers and
  alarm logic, UI smoke tests for both shells, end-to-end Windows
  install/launch/reinstall/uninstall tests and automated builds/tests for all
  packages.

## Requirements

- **Windows:** Windows 10 version 1903 or later / Windows 11, x64. .NET
  Framework 4.8 and the WebView2 Runtime are required; the installer checks for
  both and installs the runtime from the bundled Microsoft installer if it is
  missing.
- **Linux:** x64 desktop with a graphical session. The `.deb` and `.rpm`
  packages declare their GTK 3, NSS, GBM, ALSA and related runtime
  dependencies; a package manager installs them automatically. The AppImage
  bundles Electron/Chromium.
- The app must be running for alarms and timers to ring.

## Install notes

- **Windows SmartScreen:** `vbClock-Setup.exe` is not code-signed, so
  SmartScreen may show an "Unknown publisher" warning. Verify the SHA-256
  against `SHA256SUMS.txt`, then choose **More info → Run anyway** if you trust
  the file. If you downloaded it with a browser, you can also clear the
  Mark-of-the-Web first with
  `Unblock-File -LiteralPath "$env:USERPROFILE\Downloads\vbClock-Setup.exe"`.
- **Upgrading from 2.0.0 or v1:** your settings and alarms live in
  `%LOCALAPPDATA%\vbClock`, separately from the program files. The installer
  preserves that folder. If you used the v1 ZIP, delete the old extracted
  folder after installing.
- **Uninstalling:** Windows uninstall removes program files, shortcuts and
  registration but deliberately keeps `%LOCALAPPDATA%\vbClock`. Linux packages
  likewise keep user data under `~/.config/vbClock`. The AppImage keeps its
  data under `~/.config/vbClock` after you remove the AppImage file.
- **Export/Import:** Settings → Your data still creates and reads a
  `vbclock-backup.json` backup on both platforms.
- **Updates:** Windows downloads are cached under
  `%LOCALAPPDATA%\vbClock\updates`; if an update check is interrupted, click
  **Check for updates** or reopen vbClock to retry. Linux users install the
  newer `.deb`, `.rpm` or AppImage from the release download page.

## Verification

Every release asset is built from the `v2.1.0` tag by the Release workflow.
Artifacts are published only after version checks, alarm tests, Windows
installer tests and Linux package install/smoke tests pass on Ubuntu and Fedora
environments. The existing `v1` tag and `vbClock v1` release are left
untouched, and the `v2.0.0` release is not modified.
