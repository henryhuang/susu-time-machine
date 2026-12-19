#!/usr/bin/env bash
set -euo pipefail
umask 077
export TZ=Asia/Shanghai
kind=${1:-daily}
case "$kind" in
  daily) keep=90; stamp=$(date +%F) ;;
  release) keep=30; stamp=$(date +%Y%m%d-%H%M%S-%N) ;;
  *) exit 2 ;;
esac
root=/var/backups/susu-time-machine
app=/app/susu-time-machine
db=$app/data/app.db
[[ -s $db && -s $app/.env ]]
cd "$root"
exec 9>.lock
flock -w 120 9
tmp=$(mktemp -d .stage.XXXXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
sqlite3 -readonly -bail -cmd '.timeout 15000' "$db" ".backup '$tmp/app.db'"
[[ $(sqlite3 -readonly -bail "$tmp/app.db" 'PRAGMA integrity_check;') == ok ]]
[[ -z $(sqlite3 -readonly -bail "$tmp/app.db" 'PRAGMA foreign_key_check;') ]]
sqlite3 -readonly -bail "$tmp/app.db" 'SELECT count(*) FROM Story, (SELECT 1 FROM Admin LIMIT 1); SELECT imageUrl FROM StoryImage LIMIT 0; SELECT 1 FROM PersonalAssetSnapshot, MiniProgramUser, SiteConfig LIMIT 0;'
cp "$app/.env" "$tmp/.env"
(cd "$tmp"; sha256sum app.db .env > checksums; sha256sum -c checksums)
tar -cf "$tmp/snapshot.tar" -C "$tmp" app.db .env checksums
mv "$tmp/snapshot.tar" "$kind-$stamp.tar"
if [[ $kind == daily ]]; then
  # Reuse the host's protected restic credentials in a dedicated COS repository.
  set +u
  # shellcheck disable=SC1091
  source /etc/server-config-backup/env
  set -u
  export RESTIC_REPOSITORY="${RESTIC_REPOSITORY%/}-susu-private-v1" GOMAXPROCS=2
  (cd "$tmp"; restic backup --quiet --tag susu-daily app.db .env checksums)
  restic forget --quiet --tag susu-daily --group-by tags --keep-within 180d --prune
  bash /opt/susu-time-machine/media.sh "$root/$tmp/app.db"
fi
mapfile -t files < <(find . -maxdepth 1 -type f -name "$kind-*.tar" -printf '%f\n' | LC_ALL=C sort -r)
for file in "${files[@]:keep}"; do
  [[ $file =~ ^(daily|release)-[0-9-]+\.tar$ ]] && rm -- "$file"
done
echo "Verified $kind-$stamp.tar"
