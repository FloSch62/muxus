#!/usr/bin/env bash
# Installs the RPM on clean systems, checks that every library it loads came
# with it, and removes it again. The package is built on Ubuntu, where a
# dependency that an RPM distribution does not have goes unnoticed.
#
#   hack/verify-rpm.sh <package.rpm> [image...]

set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "Usage: $0 <package.rpm> [image...]" >&2
  exit 2
fi

package=$(realpath "$1")
shift
images=("$@")
if [ "${#images[@]}" -eq 0 ]; then
  images=(fedora:45 rockylinux/rockylinux:10 opensuse/tumbleweed:latest)
fi

work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cp -- "$package" "$work/muxus.rpm"

cat > "$work/check.sh" <<'CHECK'
set -euo pipefail

retry() {
  for attempt in 1 2 3; do
    if "$@" > /tmp/output 2>&1; then return 0; fi
    if [ "$attempt" -lt 3 ]; then sleep 10; fi
  done
  tail -n 30 /tmp/output >&2
  return 1
}

if command -v dnf > /dev/null; then
  retry dnf install -y --nogpgcheck --setopt=install_weak_deps=False /package/muxus.rpm
else
  retry zypper --non-interactive install --no-recommends --allow-unsigned-rpm /package/muxus.rpm
fi

rpm -q muxus
test "$(readlink -f /usr/bin/muxus)" = /opt/Muxus/muxus
test -f /usr/share/applications/muxus.desktop

app=/opt/Muxus/resources/app.asar.unpacked
for binary in \
  /opt/Muxus/muxus \
  "$app"/dist/muxus-ssh-engine.linux-x64-gnu.node \
  "$app"/node_modules/node-pty/build/Release/pty.node \
  "$app"/node_modules/@serialport/bindings-cpp/build/Release/bindings.node \
  "$app"/node_modules/@napi-rs/keyring-linux-x64-gnu/keyring.linux-x64-gnu.node; do
  libraries=$(ldd "$binary" 2>&1)
  if grep "not found" <<< "$libraries"; then
    echo "$binary does not load" >&2
    exit 1
  fi
done

rpm -e muxus
test ! -e /usr/bin/muxus
test ! -e /opt/Muxus/muxus
CHECK

pids=()
for index in "${!images[@]}"; do
  docker run --rm --volume "$work:/package:ro,z" "${images[$index]}" \
    bash /package/check.sh > "$work/$index.log" 2>&1 &
  pids+=("$!")
done

failed=0
for index in "${!images[@]}"; do
  if wait "${pids[$index]}"; then result=OK; else result=FAILED; failed=1; fi
  echo "== ${images[$index]}: $result"
  if [ "$result" = FAILED ]; then cat "$work/$index.log"; fi
done
exit "$failed"
