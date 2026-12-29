# vbClock v2.2.0

vbClock 2.2.0 adds alarm editing, tray/background mode, startup-with-system,
more reliable background alarms/timers, lower idle resource use, stopwatch/timer
improvements, and bedside/heavy-sleeper alarm options.

## What's new in 2.2.0

- **Edit alarms:** existing alarms can be edited in place (time, label, once/date
  or weekly days, sound, enabled state) from the alarm list.
- **Stopwatch:** new Stopwatch tab with start/pause/resume, lap splits, reset,
  and copy/shareable results.
- **Multiple labeled timers:** quick-add parallel timers (`+30s`, `+1m`, `+5m`,
  `+10m`) with labels, pause/restart/remove, and ring/wake support.
- **Bedside / standby mode:** dimmed full-screen bedside clock (time/date/next
  alarm) with easy exit (Esc/button).
- **Heavy-sleeper alarm options:** gradual alarm volume fade-in, snooze limit
  (or disable snooze), and optional math dismiss challenge.
- **Custom alarm sound:** pick a local audio file for alarms (stored locally on
  device). Added AMOLED wallpaper style option.
- **Tray / background mode:** closing the window keeps vbClock running in the
  system tray/notification area so alarms and timers can still ring (can be
  disabled in Settings). Tray menu: Open vbClock, Check for updates, Exit.
  Double-click restores the window.
- **Start with system:** optional setting to launch vbClock at sign-in/startup
  and keep it ready in the tray (Windows Run key; Linux autostart desktop entry).
- **Reliable background alarms/timers:** native wake scheduling restores/shows the
  window and shows a visible notification when an alarm or timer rings, including
  after autostart/background use. Missed alarm minutes are caught up after short
  sleep/throttle gaps; snoozes persist.
- **Lower background CPU/RAM:** clock rendering pauses when hidden; smooth sweep
  runs only when needed; Windows suspends/resumes WebView2 while hidden when safe.
- **Fixes:** restoring from tray reapplies the Windows dark/light title bar theme;
  only one app instance/tray icon is allowed on Windows; alarm list shows time
  remaining until the next ring.

## Downloads

| Platform | Asset | Notes |
|---|---|---|
| Windows 10 (1903+) / 11, x64 | `vbClock-Setup.exe` | Per-user installer, no administrator rights needed. Bundles Microsoft's official WebView2 Evergreen Standalone Installer (x64) so installation works offline. Includes the built-in updater. |
| Ubuntu / Debian, amd64 | `vbClock-2.2.0-amd64.deb` | Installs `/opt/vbClock/vbclock`, a desktop entry and icons. |
| Fedora / RPM-based, x86_64 | `vbClock-2.2.0-x86_64.rpm` | Installs `/opt/vbClock/vbclock`, a desktop entry and icons. |
| Linux, x86_64 | `vbClock-2.2.0-x86_64.AppImage` | Portable; make it executable (`chmod +x`) and run it. |

`SHA256SUMS.txt` lists the SHA-256 digest of every release asset. The Windows
updater uses this same file to verify downloads automatically.

## Requirements

- **Windows:** Windows 10 version 1903 or later / Windows 11, x64. .NET
  Framework 4.8 and the WebView2 Runtime are required; the installer checks for
  both and installs the runtime from the bundled Microsoft installer if it is
  missing.
- **Linux:** x64 desktop with a graphical session. The `.deb` and `.rpm`
  packages declare their GTK 3, NSS, GBM, ALSA and related runtime
  dependencies; a package manager installs them automatically. The AppImage
  bundles Electron/Chromium.
- Alarms and timers ring while vbClock is running, including when it is hidden in
  the tray/notification area.

## Install notes

- **Windows SmartScreen:** `vbClock-Setup.exe` is not code-signed, so
  SmartScreen may show an "Unknown publisher" warning. Verify the SHA-256
  against `SHA256SUMS.txt`, then choose **More info > Run anyway** if you trust
  the file.
- **Upgrading:** your settings and alarms live in `%LOCALAPPDATA%\vbClock`
  (Windows) / `~/.config/vbClock` (Linux) separately from program files.
  Installers preserve that data.
- **Uninstalling:** uninstall removes program files/shortcuts/registration but
  keeps user data.

## Verification

Every release asset is built from the `v2.2.0` tag by the Release workflow.
Artifacts are published only after version checks, alarm tests, Windows
installer tests and Linux package install/smoke tests pass. Existing `v1`,
`v2.0.0` and `v2.1.0` releases/tags are left untouched.

