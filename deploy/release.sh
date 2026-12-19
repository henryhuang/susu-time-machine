#!/usr/bin/env bash
# Invoked through ssh bash -s as root on the provisioned Linux host.
set -euo pipefail
umask 022
cd /opt/susu-time-machine
id=${1:?missing release ID}
pattern='^[0-9a-f]{40}-[0-9]+-[0-9]+$'
[[ $id =~ $pattern ]]
exec 9>releases/.deploy.lock
flock -n 9
service=susu-time-machine.service
node=$PWD/runtime/bin/node
root=$(realpath releases)
dir=$root/$id
archive=$dir.tar.gz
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
  systemctl restart "$service" || return 1
  for ((i=0;i<30;i++)); do
    sleep 1
    if running "$1" &&
      curl -fsS --max-time 5 'http://127.0.0.1:5174/api/public/stories?pageSize=1' |
        python3 -c 'import json,sys; sys.exit(json.load(sys.stdin)["total"] <= 0)' &&
      curl -fsS --max-time 5 -o /dev/null http://127.0.0.1:5174/ &&
      running "$1"; then
      return 0
    fi
  done
  return 1
}
pending=0
cleanup() {
  local rc=$?
  trap - EXIT HUP INT TERM
  rm -f -- "$archive" ".next-$id"
  if (( pending )) && [[ $(realpath current) == "$dir" ]]; then
    echo "Restoring $old" >&2
    switch_to "$old" && restart_and_check "$old" || echo 'Rollback failed' >&2
  fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
running "$old"
mkdir "$dir"
tar -xzf "$archive" --no-same-owner -C "$dir"
[[ -s $dir/.next/BUILD_ID && -s $dir/server.js && -d $dir/.next/static && -d $dir/public ]]
if ! diff -qr "$old/prisma" "$dir/prisma"; then
  echo 'Prisma changes need a separate reviewed migration' >&2
  exit 1
fi
(cd "$dir"; sudo -Hu susu-time-machine "$node" check-runtime.cjs)
install -d -m 0700 -o susu-time-machine "$dir/.next/cache"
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
switch_to "releases/$id"
restart_and_check "$dir"
pending=0
echo "Running $dir (previous $old)"

# Only direct, managed release directories. Never follow symlinks or prune by mtime.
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
    echo "Keeping in-use release $entry"
    continue
  fi
  rm -rf --one-file-system -- "$entry"
done
