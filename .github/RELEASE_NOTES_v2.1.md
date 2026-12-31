# vbClock v2.3.0

vbClock 2.3.0 fixes several UI/state bugs, lowers idle CPU and settings-drag
cost, hardens the desktop bridge, and builds Windows binaries deterministically.
It includes everything from the 2.2.0 feature set (Stopwatch, multiple labeled
timers, bedside mode, alarm editing, tray/background mode, startup with system,
custom alarm sounds and heavy-sleeper options).

## What's new in 2.3.0

- **Stopwatch controls stay put:** the Start/Pause, Lap, Reset and Copy buttons
  no longer move when many laps are added. Lap rows scroll inside their own
  fixed-height list and new laps are inserted incrementally.
- **Settings, alarms and snoozes stay in sync:**
  - Choosing or clearing a custom alarm sound now updates the sound dropdown.
  - Snooze counts survive app restarts, so the snooze limit cannot be bypassed.
  - "Reset all" now clears the stored custom alarm audio as well.
  - Imported settings refresh the automatic-update setting immediately.
  - Stored alarm times are validated to 00:00–23:59.
- **Quick timers stay responsive:** countdown text updates in place instead of
  rebuilding the timer list every second, so focus and clicks are preserved.
- **Lower resource use:**
  - The smooth clock-sweep animation only runs while the Clock view is visible;
    other views render zero clock frames per second.
  - Digital time updates once per second, and timer countdowns are driven by the
    aligned 1 Hz heartbeat.
  - Setting sliders apply and save only the changed key (with coalesced storage
    writes), cutting 100 slider input events from ~83 ms to ~10 ms.
  - The Windows shell reuses its JSON serializer instead of allocating one per
    message.
- **Security and build hardening:**
  - WebView2 ring notifications clamp title/sub length to match the Electron
    bridge.
  - Windows builds use the pinned Roslyn 4.14.0 compiler with `/deterministic+`
    and SHA-512 package verification for reproducible binaries.

## Downloads

| Platform | Asset | Notes |
|---|---|---|
| Windows 10 (1903+) / 11, x64 | `vbClock-Setup.exe` | Per-user installer, no administrator rights needed. Bundles Microsoft's official WebView2 Evergreen Standalone Installer (x64). |
| Ubuntu / Debian, amd64 | `vbClock-2.3.0-amd64.deb` | Installs `/opt/vbClock/vbclock`, desktop entry and icons. |
| Fedora / RPM-based, x86_64 | `vbClock-2.3.0-x86_64.rpm` | Installs `/opt/vbClock/vbclock`, desktop entry and icons. |
| Linux, x86_64 | `vbClock-2.3.0-x86_64.AppImage` | Portable; `chmod +x` once, then launch it. |

`SHA256SUMS.txt` lists the SHA-256 digest of every release asset.

## Requirements

- **Windows:** Windows 10 version 1903 or later / Windows 11, x64, .NET Framework
  4.8 and the WebView2 Runtime (installed from the bundled Microsoft installer
  if missing).
- **Linux:** x64 desktop with a graphical session. Dependencies are declared by
  the `.deb`/`.rpm` packages; the AppImage bundles Electron/Chromium.
- The app must be running for alarms and timers to ring.

## Install notes

- **Windows SmartScreen:** `vbClock-Setup.exe` is not code-signed, so
  SmartScreen may show an "Unknown publisher" warning. Verify the SHA-256
  against `SHA256SUMS.txt`, then choose **More info → Run anyway** if you trust
  the file.
- **Upgrading:** settings and alarms live in `%LOCALAPPDATA%\vbClock` (Windows)
  or `~/.config/vbClock` (Linux) and are preserved.
- **Export/Import:** Settings → Your data still creates and reads a
  `vbclock-backup.json` backup on both platforms.
