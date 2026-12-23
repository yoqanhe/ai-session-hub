#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
app="dist/AI Session Hub.app"
codesign --verify --strict "$app"
resources="$app/Contents/Resources"
for file in LICENSE.txt THIRD_PARTY_NOTICES.txt Figtree-LICENSE.txt Lucide-LICENSE.txt; do
  test -s "$resources/$file"
done
test ! -e "$resources/runtime.json"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
unzip -q "$resources/session-hub.vsix" -d "$work/bridge"
node scripts/privacy.mjs "$app" "$work/bridge"
ditto -c -k --keepParent --norsrc --noextattr "$app" "$work/app.zip"
unzip -tq "$work/app.zip"
mv "$work/app.zip" dist/AI-Session-Hub-macOS.zip
(cd dist && shasum -a 256 AI-Session-Hub-macOS.zip > AI-Session-Hub-macOS.zip.sha256)
