#!/usr/bin/env bash
# Install, inspect, smoke-test and remove a vbClock .deb package.
# Runs on a GitHub-hosted Ubuntu runner or inside a clean Ubuntu container.
set -euo pipefail

deb="${1:?usage: test-deb.sh <path-to-deb> <version>}"
version="${2:?usage: test-deb.sh <path-to-deb> <version>}"
deb="$(realpath "$deb")"

if [[ "$(id -u)" -eq 0 ]]; then
  SUDO=""
else
  SUDO="sudo"
fi

echo "== Inspecting $(basename "$deb") =="
info="$(dpkg-deb -f "$deb")"
printf '%s\n' "$info"
grep -qx 'Package: vbclock' <<<"$info"
grep -qx "Version: $version" <<<"$info"
grep -qx 'Architecture: amd64' <<<"$info"
grep -q '^Depends: ' <<<"$info"
grep -q '^Description: ' <<<"$info"

contents="$(dpkg-deb -c "$deb")"
for expected in \
  './opt/vbClock/vbclock' \
  './opt/vbClock/resources/app/index.html' \
  './opt/vbClock/resources/licenses/Lexend-OFL.txt' \
  './usr/share/applications/vbClock.desktop' \
  './usr/share/icons/hicolor/512x512/apps/vbclock.png'; do
  if ! grep -Fq "$expected" <<<"$contents"; then
    echo "Missing from .deb: $expected" >&2
    exit 1
  fi
done
if grep -E 'vbClock-v1|vbClock\.exe|Microsoft\.WebView2|WebView2Loader' <<<"$contents"; then
  echo 'Unexpected Windows/v1 payload in .deb' >&2
  exit 1
fi

echo "== Installing .deb =="
export DEBIAN_FRONTEND=noninteractive
${SUDO} apt-get update -qq
${SUDO} apt-get install -y -qq "$deb"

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

# dpkg must never remove the user's settings when the package is removed.
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/vbClock"
mkdir -p "$config_dir"
marker="$config_dir/deb-uninstall-test-$$.txt"
echo 'keep' >"$marker"

echo "== Removing .deb =="
${SUDO} apt-get purge -y -qq vbclock
test ! -e /opt/vbClock/vbclock
test ! -e /usr/share/applications/vbClock.desktop
test -f "$marker"
rm -f "$marker"

echo "DEB_TEST_OK ($(basename "$deb"))"
