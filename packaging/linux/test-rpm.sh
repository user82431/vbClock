#!/usr/bin/env bash
# Install, inspect, smoke-test and remove a vbClock .rpm package.
# Intended for a clean Fedora container running as root (dnf-based).
set -euo pipefail

rpm_file="${1:?usage: test-rpm.sh <path-to-rpm> <version>}"
version="${2:?usage: test-rpm.sh <path-to-rpm> <version>}"
rpm_file="$(realpath "$rpm_file")"

echo "== Inspecting $(basename "$rpm_file") =="
rpm -qpi "$rpm_file"
rpm -qp --requires "$rpm_file" | head -40
list="$(rpm -qpl "$rpm_file")"
for expected in \
  '/opt/vbClock/vbclock' \
  '/opt/vbClock/resources/app/index.html' \
  '/opt/vbClock/resources/licenses/Lexend-OFL.txt' \
  '/usr/share/applications/vbClock.desktop' \
  '/usr/share/icons/hicolor/512x512/apps/vbclock.png'; do
  if ! grep -Fxq "$expected" <<<"$list"; then
    echo "Missing from .rpm: $expected" >&2
    exit 1
  fi
done
if grep -E 'vbClock-v1|vbClock\.exe|Microsoft\.WebView2|WebView2Loader' <<<"$list"; then
  echo 'Unexpected Windows/v1 payload in .rpm' >&2
  exit 1
fi

echo "== Installing .rpm =="
dnf install -y --nogpgcheck "$rpm_file"

test -x /opt/vbClock/vbclock
test -f /opt/vbClock/resources/app/index.html
test -f /opt/vbClock/resources/app/js/clock.js
test -f /opt/vbClock/resources/licenses/Lexend-OFL.txt
test -f /usr/share/applications/vbClock.desktop
grep -q '^Name=vbClock' /usr/share/applications/vbClock.desktop
grep -q '^Exec=.*vbclock' /usr/share/applications/vbClock.desktop
grep -q '^StartupWMClass=vbClock' /usr/share/applications/vbClock.desktop
test -f /usr/share/icons/hicolor/512x512/apps/vbclock.png

smoke_root="$(mktemp -d)"
trap 'rm -rf "$smoke_root"' EXIT
report="$smoke_root/smoke-report.json"
userdata="$smoke_root/userdata"

echo "== Running installed vbClock smoke test =="
xvfb-run -a /opt/vbClock/vbclock \
  --no-sandbox --disable-gpu --disable-dev-shm-usage \
  --smoke-test --user-data-dir="$userdata" --smoke-report="$report"
cat "$report"
echo
grep -q '"ok":true' "$report"

config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/vbClock"
mkdir -p "$config_dir"
marker="$config_dir/rpm-uninstall-test-$$.txt"
echo 'keep' >"$marker"

echo "== Removing .rpm =="
dnf remove -y vbclock
test ! -e /opt/vbClock/vbclock
test ! -e /usr/share/applications/vbClock.desktop
test -f "$marker"
rm -f "$marker"

echo "RPM_TEST_OK ($(basename "$rpm_file"))"
