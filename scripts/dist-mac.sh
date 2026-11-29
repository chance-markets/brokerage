#!/bin/bash
# The Mac builds for people outside this computer: signed with the "Developer ID Application" certificate in this
# Mac's keychain and notarized by Apple with the notarytool profile "brokerage-notary", so they open with no warning.
# Set up once (the person's own steps, nothing secret passes through here):
#   Xcode > Settings > Accounts > the team > Manage Certificates > + > Developer ID Application
#   xcrun notarytool store-credentials brokerage-notary --apple-id <Apple ID> --team-id <team id>
# Without them it stops and says which is missing; `bun run dist:mac` still makes the unsigned builds. The build
# tools are this project's own, as the lockfile pins them (run `bun install --frozen-lockfile` first).
set -euo pipefail
cd "$(dirname "$0")/.."
if ! security find-identity -v -p codesigning | grep -q "Developer ID Application"; then
  echo "No Developer ID Application certificate in the keychain. Make one in Xcode (see the top of this file)." >&2
  exit 1
fi
if ! xcrun notarytool history --keychain-profile brokerage-notary >/dev/null 2>&1; then
  echo "No notarytool profile called brokerage-notary. Store one with notarytool store-credentials (see the top of this file)." >&2
  exit 1
fi
# Only the profile: naming a keychain file makes notarytool miss it (macOS keeps it in its own keychain store).
export APPLE_KEYCHAIN_PROFILE="brokerage-notary"
./node_modules/.bin/electron-vite build
./node_modules/.bin/electron-builder --mac -c.mac.notarize=true
