#!/usr/bin/env bash
set -euo pipefail
umask 077
cd /var/lib/susu-media
# The caller passes a consistent, validated SQLite snapshot.
python3 - "$1" <<'PY' | systemd-run --quiet --wait --pipe --collect \
  -p User=susu-media -p UMask=0077 -p ProtectSystem=strict -p ProtectHome=true \
  -p ReadWritePaths=/var/lib/susu-media/media -p WorkingDirectory=/var/lib/susu-media/media \
  -p EnvironmentFile=/app/susu-time-machine/.env \
  /opt/susu-time-machine/runtime/bin/node /opt/susu-time-machine/backup-media.cjs
import json, re, sqlite3, sys
db = sqlite3.connect('file:' + sys.argv[1] + '?mode=ro', uri=True)
urls = {v for v, in db.execute("SELECT imageUrl FROM StoryImage UNION SELECT coverImage FROM Story") if v}
for value, in db.execute("SELECT value FROM SiteConfig WHERE key='home_hero_image'"):
    urls.update(re.findall(r'https://[^"\s]+', value))
print(json.dumps(sorted(urls)))
PY
restic backup --quiet --tag susu-media-daily media
restic forget --quiet --tag susu-media-daily --group-by tags --keep-within 180d --prune
