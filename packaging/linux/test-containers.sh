#!/usr/bin/env bash
# Runs the .deb and .rpm install tests in clean distribution containers.
set -euo pipefail

version="${1:?usage: test-containers.sh <version>}"
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
deb="$root/dist/linux/vbClock-${version}-amd64.deb"
rpm_file="$root/dist/linux/vbClock-${version}-x86_64.rpm"
test -f "$deb"
test -f "$rpm_file"

echo "== Ubuntu 24.04 container: .deb install/run/remove =="
docker run --rm --shm-size=512m \
  -v "$root/dist/linux:/artifacts:ro" \
  -v "$root/packaging/linux:/scripts:ro" \
  -e DEBIAN_FRONTEND=noninteractive \
  -e APP_VERSION="$version" \
  ubuntu:24.04 \
  bash -lc 'apt-get update -qq && apt-get install -y -qq xvfb xauth ca-certificates file fonts-dejavu-core >/dev/null && bash /scripts/test-deb.sh "/artifacts/vbClock-${APP_VERSION}-amd64.deb" "$APP_VERSION"'

echo "== Fedora container: .rpm install/run/remove =="
docker run --rm --shm-size=512m \
  -v "$root/dist/linux:/artifacts:ro" \
  -v "$root/packaging/linux:/scripts:ro" \
  -e APP_VERSION="$version" \
  fedora:42 \
  bash -lc 'dnf install -y -q xorg-x11-server-Xvfb xorg-x11-xauth ca-certificates file dejavu-sans-fonts >/dev/null && bash /scripts/test-rpm.sh "/artifacts/vbClock-${APP_VERSION}-x86_64.rpm" "$APP_VERSION"'

echo 'CONTAINER_TESTS_OK'
