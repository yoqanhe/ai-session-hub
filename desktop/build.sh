set -eu
cd "$(dirname "$0")/.."
export TMPDIR="${TMPDIR:-/tmp}"
mkdir -p dist
work=$(mktemp -d "$PWD/dist/.build.XXXXXX")
trap 'rm -rf "$work"' EXIT
app="$work/AI Session Hub.app"
mkdir -p "$app/Contents/"{MacOS,Resources}
cat > "$app/Contents/Info.plist" <<'PLIST'
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>SessionHub</string>
<key>CFBundleVersion</key><string>2</string>
<key>CFBundleShortVersionString</key><string>0.1.1</string>
<key>CFBundleIconFile</key><string>SessionHub.icns</string>
<key>CFBundleIdentifier</key><string>local.ai.sessionhub</string>
<key>CFBundleName</key><string>AI Session Hub</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
PLIST
mkdir "$work/SessionHub.iconset" "$work/runtime"
node desktop/runtime.mjs "$work/runtime" "$work/inputs.json"
"$work/runtime/node" --no-warnings "$work/runtime/hub.mjs" --help >/dev/null
resources="$app/Contents/Resources"
mv "$work/runtime" "$resources/runtime"
node desktop/notices.mjs "$resources" "$work/inputs.json"
swift -module-cache-path "$TMPDIR/hub-modules" desktop/icon.swift "$work/SessionHub.iconset"
iconutil -c icns "$work/SessionHub.iconset" -o "$app/Contents/Resources/SessionHub.icns"
cp "$work/SessionHub.iconset/icon_256x256.png" dist/SessionHub.png
(cd desktop/bridge && zip -Xq "$work/session-hub.vsix" extension/index.js extension/package.json extension.vsixmanifest "[Content_Types].xml")
mv "$work/session-hub.vsix" "$resources/"
node desktop/theme.mjs "$app/Contents/Resources"
swiftc desktop/Handoff.swift -module-cache-path "$TMPDIR/hub-modules" desktop/main.swift -o "$app/Contents/MacOS/SessionHub"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
dest="$PWD/dist/AI Session Hub.app"
if [ -d "$dest" ]; then mv "$dest" "$work/previous"; fi
if ! mv "$app" "$dest"; then
  if [ -d "$work/previous" ]; then mv "$work/previous" "$dest"; fi
  exit 1
fi
echo "$dest"
