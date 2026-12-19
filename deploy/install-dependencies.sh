#!/usr/bin/env bash
set -euo pipefail
export PATH=/opt/susu-time-machine/runtime/bin:/usr/bin:/bin
export DATABASE_URL=file:/tmp/susu-build-unused.db NEXT_TELEMETRY_DISABLED=1
npm ci --no-audit --no-fund
node_modules/.bin/prisma generate
node -e 'require("sharp"); require("@prisma/client")'
