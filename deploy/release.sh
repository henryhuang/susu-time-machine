#!/usr/bin/env bash
# Invoked through ssh bash -s as root on the provisioned Linux host.
set -euo pipefail
umask 022
cd /opt/susu-time-machine
phase=${1:?missing phase}
id=${2:?missing release ID}
digest=${3:?missing SHA256}
log() { echo "$(date -u -Is) $*" >&2 || true; }
pattern='^[0-9a-f]{40}-[0-9]+-[0-9]+$'
[[ $id =~ $pattern && $digest =~ ^[0-9a-f]{64}$ ]]
exec 9>releases/.deploy.lock
flock -w 20 9 || { log "Deployment lock busy"; exit 1; }
service=susu-time-machine.service
node=$PWD/runtime/bin/node
root=$(realpath releases)
dir=$root/$id
archive=$dir.tar.gz
part=$archive.part
verify() {
  local actual
  [[ -f $1 && ! -L $1 ]]
  actual=$(sha256sum -- "$1")
  log "Remote SHA256=${actual%% *} for ${1##*/}"
  if [[ ${actual%% *} != "$digest" ]]; then
    log "SHA256 mismatch, removing corrupt archive"
    rm -f -- "$1"
    exit 42
  fi
  log "SHA256 verified"
}
case $phase in
  prepare)
    command -v rsync
    log "Cleaning abandoned packages older than 24h"
    # ctime is local to the receiver. The exclusive lock excludes active rsync writers.
    now=$(date +%s)
    for file in "$root"/*.tar.gz{,.part}; do
      [[ -f $file && ! -L $file && ${file%%.tar.gz*} != "$dir" ]] || continue
      name=${file##*/}
      [[ ${name%.tar.gz.part} =~ $pattern || ${name%.tar.gz} =~ $pattern ]] || continue
      changed=$(stat -c %Z "$file")
      if (( now - changed > 86400 )); then
        log "Removing stale $name"
        rm -f -- "$file"
      fi
    done
    exit 0 ;;
  verify)
    [[ ! -e $archive && ! -L $archive ]]
    verify "$part"
    mv -T -- "$part" "$archive"
    log "Promoted $id.tar.gz"
    exit 0 ;;
  activate) verify "$archive" ;;
  *) exit 2 ;;
esac
old=$(realpath -e current)
[[ -L current && ${old%/*} == "$root" && -s $old/.next/BUILD_ID ]]
[[ -s $archive && ! -e $dir && ! -L $dir ]]
switch_to() {
  ln -s "$1" ".next-$id" && mv -Tf ".next-$id" current
}
running() {
  local pid
  systemctl is-active --quiet "$service" || return 1
  pid=$(systemctl show -p MainPID --value "$service") || return 1
  [[ $pid =~ ^[1-9][0-9]*$ && $(readlink "/proc/$pid/cwd") == "$1" ]]
}
restart_and_check() {
  log "Restarting $service for $1"
  timeout 60 systemctl restart "$service" || return 1
  log "Checking MainPID, stories API and homepage"
  local deadline=$((SECONDS + 60))
  while (( SECONDS < deadline )); do
    sleep 1
    if running "$1" &&
      curl -fsS --max-time 5 'http://127.0.0.1:5174/api/public/stories?pageSize=1' |
        python3 -c 'import json,sys; sys.exit(json.load(sys.stdin)["total"] <= 0)' &&
      curl -fsS --max-time 5 -o /dev/null http://127.0.0.1:5174/ &&
      running "$1"; then
      log "Healthy $1"
      return 0
    fi
  done
  log "Health check failed for $1"
  return 1
}
pending=0
cleanup() {
  local rc=$?
  trap - EXIT
  trap '' HUP INT TERM PIPE
  set +e
  if (( rc )); then log "Activation failed (exit $rc)"; fi
  rm -f -- "$archive" ".next-$id"
  if (( pending )) && [[ $(realpath current) == "$dir" ]]; then
    log "Rolling back current to $old"
    if ! switch_to "$old" || ! restart_and_check "$old"; then
      log "Rollback failed"
    fi
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM PIPE
running "$old"
log "Extracting release $id"
mkdir "$dir"
tar -xzf "$archive" --no-same-owner -C "$dir"
[[ -s $dir/.next/BUILD_ID && -s $dir/server.js && -d $dir/.next/static && -d $dir/public ]]
log "Checking Prisma compatibility"
if ! diff -qr "$old/prisma" "$dir/prisma"; then
  echo 'Prisma changes need a separate reviewed migration' >&2
  exit 1
fi
log "Checking runtime dependencies"
(cd "$dir"; sudo -Hu susu-time-machine "$node" check-runtime.cjs)
install -d -m 0700 -o susu-time-machine "$dir/.next/cache"
log "Backing up database"
bash /opt/susu-time-machine/backup.sh release

# Existing installations still run next start. Keep the legacy path for rollback.
dropin=/etc/systemd/system/$service.d
install -d -m 0755 "$dropin"
cat > "$dropin/.standalone-$id" <<'UNIT'
[Service]
ExecStart=
ExecStart=/bin/sh -c 'if test -s server.js; then export HOSTNAME=127.0.0.1; exec /opt/susu-time-machine/runtime/bin/node server.js; else exec /opt/susu-time-machine/runtime/bin/node node_modules/next/dist/bin/next start -H 127.0.0.1; fi'
UNIT
mv -f "$dropin/.standalone-$id" "$dropin/90-susu-standalone.conf"
systemctl daemon-reload
[[ $(realpath current) == "$old" ]]
pending=1
log "Switching current to $id"
switch_to "releases/$id"
restart_and_check "$dir"
pending=0
log "Running $dir (previous $old)"

# Only direct, managed release directories. Never follow symlinks or prune by mtime.
log "Pruning historical releases"
for entry in "$root"/*; do
  [[ -d $entry && ! -L $entry && ${entry##*/} =~ $pattern ]] || continue
  [[ $entry != "$dir" && $entry != "$old" ]] || continue
  [[ $(realpath -e current) == "$dir" ]] && running "$dir" || exit 1
  if ! python3 - "$entry" <<'PYTHON'
import glob, os, sys
root = sys.argv[1]
for path in glob.glob("/proc/[0-9]*/cwd"):
    try:
        cwd = os.readlink(path)
    except (FileNotFoundError, ProcessLookupError):
        continue
    if cwd == root or cwd.startswith(root + "/"):
        sys.exit(1)
PYTHON
  then
    log "Keeping in-use release $entry"
    continue
  fi
  log "Removing $entry"
  rm -rf --one-file-system -- "$entry"
done
log "Activation complete in ${SECONDS}s"
