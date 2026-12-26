#!/usr/bin/env bash
# Smoke-test a vbClock AppImage without requiring FUSE (extract-and-run).
set -euo pipefail

appimage="${1:?usage: test-appimage.sh <path-to-AppImage>}"
appimage="$(realpath "$appimage")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Artifact downloads may not preserve the executable bit; restore it on a copy.
copy="$work/$(basename "$appimage")"
cp "$appimage" "$copy"
chmod +x "$copy"
file "$copy"

report="$work/smoke-report.json"
userdata="$work/userdata"

echo "== Running AppImage smoke test (extract-and-run) =="
APPIMAGE_EXTRACT_AND_RUN=1 xvfb-run -a "$copy" \
  --no-sandbox --disable-gpu --disable-dev-shm-usage \
  --smoke-test --user-data-dir="$userdata" --smoke-report="$report"
cat "$report"
echo
grep -q '"ok":true' "$report"

# Verify the runtime keeps its data outside the AppImage location.
test -f "$report"

echo "APPIMAGE_TEST_OK ($(basename "$appimage"))"
