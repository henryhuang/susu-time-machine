#!/usr/bin/env bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
export DATABASE_URL="file:$tmp/check.db" APP_URL=http://localhost:15174
export AUTH_SECRET=ci-only-secret-value-with-at-least-32-chars NEXT_TELEMETRY_DISABLED=1
archive=${RUNNER_TEMP:?}/susu-time-machine.tar.gz
node_modules/.bin/prisma validate
npm run prisma:deploy
npm run build
bash deploy/package.sh "$archive"
bash deploy/smoke.sh "$archive"
