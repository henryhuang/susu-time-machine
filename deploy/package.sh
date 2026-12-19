#!/usr/bin/env bash
set -euo pipefail
archive=${1:?absolute archive path required}
[[ $archive == /* ]]
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
app=$work/app
mkdir -p "$app/.next" "$app/prisma"
cp -R .next/standalone/{server.js,node_modules,.next} "$app/"
cp -R public "$app/"
cp -R .next/static "$app/.next/"
cp -R prisma/{schema.prisma,migrations} "$app/prisma/"
cp deploy/check-runtime.cjs "$app/"
node_modules/.bin/esbuild scripts/backfill-story-short-links.ts --platform=node --target=node22 \
  --bundle --external:@prisma/client --outfile="$app/backfill.cjs"
echo '{"private":true,"scripts":{"start":"node server.js","stories:short-links":"node backfill.cjs"}}' > "$app/package.json"
lock=$PWD/package-lock.json
cd "$app"
[[ -s server.js && -s .next/BUILD_ID && ! -e .next/cache ]]
# Next traces its optional TS config loader. server.js already embeds the compiled config.
rm -rf node_modules/typescript
node - "$lock" <<'JS'
const { existsSync } = require("node:fs");
for (const [path, pkg] of Object.entries(require(process.argv[2]).packages)) {
  if (pkg.dev && existsSync(path)) throw new Error("Unexpected dev dependency: " + path);
}
JS
if find . \( -name '.env*' -o -name '*.db' -o -name '*.sqlite' -o -type l \) -print | grep .; then
  echo 'Unexpected configuration, database or symlink in release' >&2
  exit 1
fi
du -sh .next .next/static public prisma node_modules node_modules/{.prisma,@prisma,@img,next,sharp}
echo "Release before compression:"
du -sh .
tar -czf "$archive" .
echo "Compressed archive:"
du -h "$archive"
if (( $(du -sk . | cut -f1) > 204800 )); then
  echo "::warning::Release exceeds 200 MiB"
fi
