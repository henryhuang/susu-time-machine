#!/usr/bin/env bash
# Run as root on the provisioned host. Never run schema changes from the release job.
set -euo pipefail
umask 022
cd /opt/susu-time-machine
id=${1:?missing release ID}
[[ $id =~ ^[0-9a-f]{40}-[0-9]+-[0-9]+$ ]]
exec 9>releases/.deploy.lock
flock -n 9
old=$(readlink current)
dir=releases/$id
archive=$dir.tar.gz
[[ -s $old/.next/BUILD_ID && -s $archive && ! -e $dir ]]
trap 'rm -f -- "$archive" ".next-$id"' EXIT
mkdir "$dir"
tar -xzf "$archive" --no-same-owner -C "$dir"
[[ -s $dir/.next/BUILD_ID && -s $dir/package-lock.json ]]
if ! diff -qr "$old/prisma" "$dir/prisma"; then
  echo 'Prisma changes need a separate reviewed migration' >&2
  exit 1
fi
if cmp -s "$old/package-lock.json" "$dir/package-lock.json" && cmp -s "$old/package.json" "$dir/package.json"; then
  cp -a --reflink=auto "$old/node_modules" "$dir/"
else
  chown susu-build "$dir"
  (cd "$dir"; sudo -Hu susu-build bash deploy/install-dependencies.sh)
  chown -R root:root "$dir"
fi
install -d -m 0700 -o susu-time-machine "$dir/.next/cache"
bash /opt/susu-time-machine/backup.sh release
switch_to() {
  ln -s "$1" ".next-$id" && mv -Tf ".next-$id" current
}
restart_and_check() {
  systemctl restart susu-time-machine.service || return 1
  for ((i=0;i<30;i++)); do
    sleep 1
    if systemctl is-active --quiet susu-time-machine &&
      curl -fsS --max-time 5 'http://127.0.0.1:5174/api/public/stories?pageSize=1' |
        python3 -c 'import json,sys; assert json.load(sys.stdin)["total"] > 0' &&
      curl -fsS --max-time 5 -o /dev/null http://127.0.0.1:5174/; then
      return 0
    fi
  done
  return 1
}
switch_to "$dir"
if ! restart_and_check; then
  echo "Restoring $old" >&2
  switch_to "$old"
  restart_and_check || echo 'Rollback failed' >&2
  exit 1
fi
echo "Running $dir (previous $old)"
keep=3
while read -r entry; do
  [[ $entry == "$dir" || $entry == "$old" ]] && continue
  if ((keep > 0)); then keep=$((keep-1)); else rm -rf -- "$entry"; fi
done < <(find releases -regextype posix-extended -mindepth 1 -maxdepth 1 -type d \
  -regex 'releases/[0-9a-f]{40}-[0-9]+-[0-9]+' -printf '%T@ %p\n' | sort -rn | cut -d' ' -f2)
