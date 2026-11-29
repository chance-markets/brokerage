#!/bin/bash
# Puts the signed Mac build where people and the app get it: Chance's R2 bucket on Cloudflare, served at
# https://downloads.chance.cc/brokerage/.
#   Chance-Brokerage-<version>.dmg             the download, kept for good
#   Chance-Brokerage-<version>-universal.zip   what the app updates itself from (with its .blockmap)
#   latest.json                                { version, mac }: https://brokerage.chance.cc/api/desktop/download/mac
#                                              sends people on to its DMG (the README's, banner's and site's link)
#   latest-mac.yml                             what the app checks for a new version: written last
#
# Once: a Cloudflare login for Chance's account, kept apart from any other (it opens the browser):
#   npx wrangler@4.168.0 auth create chance
# then `bash scripts/release-mac.sh setup` makes the bucket and lets the site read latest.json, and
# downloads.chance.cc is connected to the bucket in Cloudflare (R2 > chance-downloads > Settings > Custom Domains).
# Each release: raise "version" in package.json, `bash scripts/dist-mac.sh`, then `bash scripts/release-mac.sh`.
set -euo pipefail
cd "$(dirname "$0")/.."
PROFILE="${CLOUDFLARE_PROFILE:-chance}"
BUCKET="${DOWNLOADS_BUCKET:-chance-downloads}"
HOST="${DOWNLOADS_HOST:-https://downloads.chance.cc}"
SITE="${DOWNLOADS_SITE:-https://brokerage.chance.cc}"
# The named login, unless a Cloudflare API token is set for the run. One exact version of Cloudflare's tool, never
# whatever is newest on the day.
WRANGLER="wrangler@4.168.0"
PF=""; [ -n "${CLOUDFLARE_API_TOKEN:-}" ] || PF="--profile $PROFILE"
wr() { npx --yes "$WRANGLER" "$@" $PF; }

if [ "${1:-}" = "setup" ]; then
  wr r2 bucket create "$BUCKET" || echo "(The bucket may be there already.)"
  cors=$(mktemp)
  printf '{"rules":[{"allowed":{"origins":["%s"],"methods":["GET","HEAD"]},"maxAgeSeconds":3600}]}\n' "$SITE" > "$cors"
  wr r2 bucket cors set "$BUCKET" --file "$cors" --force
  rm -f "$cors"
  echo "Now connect downloads.chance.cc to $BUCKET: Cloudflare > R2 > $BUCKET > Settings > Custom Domains > Add."
  exit 0
fi

VERSION=$(node -p "require('./package.json').version")
DMG="Chance-Brokerage-$VERSION.dmg"
ZIP="Chance-Brokerage-$VERSION-universal.zip"
for f in "release/$DMG" "release/$ZIP" release/latest-mac.yml; do
  [ -f "$f" ] || { echo "No $f. Build it first: bash scripts/dist-mac.sh" >&2; exit 1; }
done
grep -q "version: $VERSION" release/latest-mac.yml || { echo "release/latest-mac.yml isn't for $VERSION. Build again." >&2; exit 1; }
# Only a build Apple notarized goes out.
APP="release/mac-universal/Chance Brokerage.app"
xcrun stapler validate "$APP" >/dev/null || { echo "$APP isn't notarized. Build it with scripts/dist-mac.sh." >&2; exit 1; }

put() { wr r2 object put "$BUCKET/brokerage/$1" --file "$2" --content-type "$3" --cache-control "$4" --remote; }
KEEP="public, max-age=31536000, immutable"
put "$DMG" "release/$DMG" application/x-apple-diskimage "$KEEP"
put "$ZIP" "release/$ZIP" application/zip "$KEEP"
for b in "release/$DMG.blockmap" "release/$ZIP.blockmap"; do [ -f "$b" ] && put "$(basename "$b")" "$b" application/octet-stream "$KEEP"; done
printf '{"version":"%s","mac":"%s/brokerage/%s"}\n' "$VERSION" "$HOST" "$DMG" > release/latest.json
put "latest.json" release/latest.json application/json "no-cache"
put "latest-mac.yml" release/latest-mac.yml text/yaml "no-cache"
echo "Published $VERSION: https://brokerage.chance.cc/api/desktop/download/mac"
