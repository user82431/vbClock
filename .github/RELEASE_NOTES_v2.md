# vbClock v2

vbClock 2.0.0 is the first cross-platform release. It keeps the Windows desktop
app and adds Linux packages built from the same web UI.

> **Repository visibility:** this repository is private, so this release and
> its assets are available only to people with access to the repository.

## Downloads

| Platform | Asset | Notes |
|---|---|---|
| Windows 10 (1903+) / 11, x64 | `vbClock-Setup.exe` | Per-user installer, no administrator rights needed. Bundles Microsoft's official WebView2 Evergreen Standalone Installer (x64) so installation works offline. |
| Ubuntu / Debian, amd64 | `vbClock-2.0.0-amd64.deb` | Installs `/opt/vbClock/vbclock`, a desktop entry and icons. |
| Fedora / RPM-based, x86_64 | `vbClock-2.0.0-x86_64.rpm` | Installs `/opt/vbClock/vbclock`, a desktop entry and icons. |
| Linux, x86_64 | `vbClock-2.0.0-x86_64.AppImage` | Portable; make it executable (`chmod +x`) and run it. |

`SHA256SUMS.txt` lists the SHA-256 digest of every release asset.

## What's new

- **Windows installer:** standard per-user installation under
  `%LOCALAPPDATA%\Programs\vbClock`, Start Menu shortcut, optional desktop
  shortcut, uninstaller and an offline WebView2 Runtime check/install.
- **Linux support:** a small Electron shell packages the same clock, alarms,
  timer and settings UI for Linux. It uses a secure `app://` protocol, keeps
  Node integration disabled, blocks unexpected navigation and permission
  requests, and keeps timers running while the window is minimised.
- **Version 2.0.0:** Windows assembly and manifest versions are now 2.0.0.0.
- **Security hardening carried forward:** URL validation, navigation and
  web-message restrictions, CSP, WebView2 package hash verification and
  Authenticode + SHA-256 verification of the bundled runtime installer.
- **Tests and automation:** unit tests for the Electron security helpers, UI
  smoke tests for both shells, end-to-end Windows install/launch/reinstall/
  uninstall tests and automated builds/tests for all packages.
- **Documentation:** MIT license clarified, project documentation updated and
  third-party notices added for Lexend, WebView2, Electron and Chromium.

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
  SmartScreen may warn before running it.
- **Upgrading from v1:** your settings and alarms live in
  `%LOCALAPPDATA%\vbClock`, separately from the program files. The v2 installer
  preserves that folder. If you used the v1 ZIP, delete the old extracted
  folder after installing v2.
- **Uninstalling:** Windows uninstall removes program files, shortcuts and
  registration but deliberately keeps `%LOCALAPPDATA%\vbClock`. Linux packages
  likewise keep user data under `~/.config/vbClock`. The AppImage keeps its
  data under `~/.config/vbClock` after you remove the AppImage file.
- **Export/Import:** Settings → Your data still creates and reads a
  `vbclock-backup.json` backup on both platforms.

## Verification

Every release asset is built from the `v2.0.0` tag by the Release workflow.
Artifacts are published only after version checks, Windows installer tests and
Linux package install/smoke tests pass on Ubuntu and Fedora environments.
The existing `v1` tag and `vbClock v1` release are left untouched.
