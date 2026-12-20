#!/usr/bin/env bash
set -euo pipefail
work=$(mktemp -d)
trap 'if [[ -n ${pid:-} ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" || true; fi; rm -rf -- "$work"' EXIT
tar -xzf "$1" -C "$work"
cd "$work"
unset NODE_PATH
export NODE_ENV=production HOSTNAME=127.0.0.1 PORT=15174 NEXT_TELEMETRY_DISABLED=1
# The production service account cannot write alongside the generated schema.
(
  chmod a-w node_modules/.prisma/client
  trap 'chmod u+w node_modules/.prisma/client' EXIT
  node check-runtime.cjs
)
SHORT_LINK_API_URL=http://127.0.0.1:9000 SHORT_LINK_API_TOKEN=ci node backfill.cjs
node server.js &
pid=$!
base=http://127.0.0.1:$PORT
for ((i=0;i<30;i++)); do
  kill -0 "$pid"
  if curl -fs --max-time 4 "$base/api/public/stories?pageSize=1" > stories.json; then break; fi
  sleep 1
done
node -e 'require("node:assert/strict").equal(require("./stories.json").total, 0)'
curl -fsS --max-time 10 "$base/" -o /dev/null
asset=$(find .next/static -name '*.js' | sed -n '1p')
curl -fsS "$base/_next/${asset#.next/}" | cmp - "$asset"
file=$(find public -name 'MP_verify_*.txt' | sed -n '1p')
curl -fsS "$base/${file#public/}" | cmp - "$file"
kill -0 "$pid"
