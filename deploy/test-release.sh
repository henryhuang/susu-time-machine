#!/usr/bin/env bash
# Linux only. Run the actual sender and receiver locally with a simulated SSH transport.
set -euo pipefail
tmp=$(realpath "$(mktemp -d)")
trap 'rm -rf -- "$tmp"' EXIT
export RUNNER_TEMP=$tmp GITHUB_ENV=$tmp/env GITHUB_RUN_ID=7 GITHUB_RUN_ATTEMPT=1
export GITHUB_SHA DEPLOY_START RELEASE_SHA256
GITHUB_SHA=$(printf '%040d' 1)
DEPLOY_START=$(date +%s)
export PATH="$tmp/bin:$PATH"
mkdir -p "$tmp"/{bin,deploy,releases,proc/123,app/{.next/static,public,prisma}}
for script in transfer release; do
  sed -e "s|/opt/susu-time-machine|$tmp|g;s|/etc/systemd|$tmp/systemd|g;s|/proc/|$tmp/proc/|g" \
      -e 's/ -o susu-time-machine / /;s/sleep ".*attempt.*"/sleep 0/;' \
      -e 's/--partial/--stats --no-human-readable --partial/;s/flock -w 20/flock -w 1/;s/SECONDS + 60/SECONDS + 2/' \
      "deploy/$script.sh" > "$tmp/deploy/$script.sh"
done
cd "$tmp"
cat > bin/ssh <<'MOCK'
#!/usr/bin/env bash
set -eu
[[ $1 == -F && $3 == production ]]
shift 3
if [[ $1 == flock* ]]; then
  echo "$*" >> "$RUNNER_TEMP/transfers"
  if [[ -f offline ]]; then exit 255; fi
  if [[ -f interrupt ]]; then
    rm interrupt
    # Forward the protocol handshake immediately, then cut the data stream.
    python3 -c '
import os
remaining = 400000
while remaining:
    chunk = os.read(0, min(remaining, 4096))
    if not chunk:
        break
    remaining -= os.write(1, chunk)
' | bash -c "$*" || true
    stat -c %s "$RUNNER_TEMP"/releases/*.part > partial-size
    exit 255
  fi
fi
exec bash -c "$*"
MOCK
cat > bin/systemctl <<'MOCK'
#!/usr/bin/env bash
case $1 in
  show) echo 123 ;;
  restart)
    if [[ -f current/bad-start ]]; then exit 1; fi
    ln -sfn "$(realpath current)" proc/123/cwd ;;
esac
MOCK
cat > bin/curl <<'MOCK'
#!/usr/bin/env bash
[[ ! -f current/bad-health ]] || exit 1
echo '{"total":1}'
MOCK
printf '#!/bin/bash\nexit 0\n' > bin/sudo
chmod +x bin/*
echo 'touch backed-up' > backup.sh
echo ok > app/.next/BUILD_ID
head -c 2000000 /dev/urandom > app/server.js
old=releases/$GITHUB_SHA-6-1
cp -r app "$old"
ln -s "$old" current
systemctl restart
package() {
  tar -czf susu-time-machine.tar.gz -C app .
  RELEASE_SHA256=$(sha256sum susu-time-machine.tar.gz | cut -d' ' -f1)
}
run() { bash deploy/transfer.sh "$1"; }
reject() { if run "$1"; then echo "Unexpected success: $1"; exit 1; fi; }
package
# Simulate old receiver ctimes without changing the system clock.
touch "$old.tar.gz.part" "$old.tar.gz" releases/unmanaged.tar.gz.part
ln -s "$tmp/app/server.js" "releases/$GITHUB_SHA-6-2.tar.gz.part"
printf '#!/bin/bash\necho 0\n' > bin/stat
chmod +x bin/stat
REMOTE_HOST=localhost REMOTE_USER=root REMOTE_PORT=22 SSH_PRIVATE_KEY=test SSH_KNOWN_HOSTS=test run prepare
rm bin/stat
[[ ! -e $old.tar.gz.part && ! -e $old.tar.gz && -e releases/unmanaged.tar.gz.part ]]
[[ -L releases/$GITHUB_SHA-6-2.tar.gz.part ]]
rm releases/unmanaged.tar.gz.part "releases/$GITHUB_SHA-6-2.tar.gz.part"
first=releases/$GITHUB_SHA-7-1
touch interrupt
LC_ALL=C run upload | tee upload.log
grep -qx UPLOAD_ATTEMPT=2 env
(( $(cat partial-size) > 0 && $(cat partial-size) < 2000000 ))
sent=$(awk '/Total bytes sent:/ {print $NF}' upload.log)
[[ $sent =~ ^[0-9]+$ ]]
(( sent > 0 && sent < 1900000 ))
cmp susu-time-machine.tar.gz "$first.tar.gz.part"
# Same-size corruption: skip on append, then recover with the one remaining attempt.
printf x | dd of="$first.tar.gz.part" conv=notrunc status=none
UPLOAD_ATTEMPT=2 run verify
[[ $(wc -l < transfers) == 3 ]]
run activate
[[ -e backed-up && current -ef $first && -d $old ]]

GITHUB_RUN_ATTEMPT=2
second=releases/$GITHUB_SHA-7-2
touch offline
reject upload
[[ $(wc -l < transfers) == 6 && current -ef $first ]]
rm offline
# Cancel before verification, then try to bypass the gate.
head -c 100 susu-time-machine.tar.gz > "$second.tar.gz.part"
reject activate
UPLOAD_ATTEMPT=3 reject verify
[[ ! -e $second.tar.gz.part && ! -d $second && current -ef $first ]]
run upload
run verify
echo corrupt >> "$second.tar.gz"
reject activate
[[ ! -d $second && current -ef $first ]]

for failure in bad-start bad-health; do
  GITHUB_RUN_ATTEMPT=$((GITHUB_RUN_ATTEMPT + 1))
  touch "app/$failure"
  package
  run upload
  run verify
  reject activate
  [[ current -ef $first && proc/123/cwd -ef $first && -d $old ]]
  rm "app/$failure"
done
package
GITHUB_RUN_ATTEMPT=5
run upload &
pid=$!
GITHUB_RUN_ATTEMPT=6
run upload
wait "$pid"
cmp "releases/$GITHUB_SHA-7-5.tar.gz.part" "releases/$GITHUB_SHA-7-6.tar.gz.part"
# Hold the same lock as an active receiver.
(
  flock -s 8
  reject verify
) 8<releases/.deploy.lock
run verify
mkdir proc/456
ln -s "$tmp/$old" proc/456/cwd
run activate
[[ current -ef releases/$GITHUB_SHA-7-6 && -d $first && -d $old ]]
[[ ! -e releases/$GITHUB_SHA-7-3 && ! -e releases/$GITHUB_SHA-7-4 ]]
rm proc/456/cwd
GITHUB_RUN_ATTEMPT=5
run verify
run activate
[[ current -ef releases/$GITHUB_SHA-7-5 && -d releases/$GITHUB_SHA-7-6 ]]
[[ ! -e $first && ! -e $old ]]
echo "Release tests passed"
