#!/usr/bin/env bash
# Builds "SCYLAX - AI Security Dashboard.app" and a versioned zip + manifest under macos/build/.
#
# Signing: uses MPA_CODESIGN_IDENTITY when set. Otherwise picks the first
# "Apple Development" identity, or falls back to an ad-hoc signature. Notarization is
# not attempted here; see macos/README.md for the Developer ID + notarytool steps.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="$(cd "$HERE/.." && pwd)"
APP_NAME="SCYLAX - AI Security Dashboard"
BIN_NAME="MyPersonalAssistant"
BUNDLE_ID="local.mypersonalassistant.app"
VERSION="$(tr -d '[:space:]' < "$HERE/VERSION")"
BUILD_NUMBER="$(git -C "$REPO" rev-list --count HEAD)"
COMMIT="$(git -C "$REPO" rev-parse --short HEAD)"
DIRTY=""
if [[ -n "$(git -C "$REPO" status --porcelain -- macos)" ]]; then DIRTY="-dirty"; fi

BUILD_DIR="$HERE/build"
APP="$BUILD_DIR/$APP_NAME.app"
ARTIFACT="My-Personal-Assistant-${VERSION}-${BUILD_NUMBER}-${COMMIT}${DIRTY}"

echo "==> Compiling (release)"
swift build -c release --package-path "$HERE"
BIN_DIR="$(swift build -c release --package-path "$HERE" --show-bin-path)"

echo "==> Assembling $APP"
# The runtime's folders are read-only in a finished build (see Signing), so make them removable first.
if [[ -d "$APP/Contents/Resources/runtime" ]]; then chmod -R u+w "$APP/Contents/Resources/runtime"; fi
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN_DIR/$BIN_NAME" "$APP/Contents/MacOS/$BIN_NAME"

echo "==> Building the packaged runtime (pinned Python, locked Hermes, backend)"
MPA_RUNTIME_OUT="$BUILD_DIR/runtime" "$HERE/scripts/build-runtime.sh"
# Bytecode left over from building the runtime is not copied: caches written inside a sealed app break
# the seal, and a cached piper package broke espeak phoneme loading in testing. The runtime never writes
# bytecode at run time; the next step compiles fresh bytecode (everything except piper) before signing.
rsync -a --exclude '__pycache__' --exclude '*.pyc' "$BUILD_DIR/runtime/" "$APP/Contents/Resources/runtime/"

echo "==> Precompiling Python bytecode into the bundle"
# Without bytecode, every Python process the app starts (each `hermes` command, the backend, the
# pollers) recompiles everything it imports: about 2.5 s per Hermes command, which made the Kanban
# board take 5-30 s to open. Compiling here, before signing, puts the .pyc files inside the seal,
# so nothing is written at run time. unchecked-hash: Python uses them without comparing source
# timestamps, which copying and zipping can change. piper stays uncompiled (see the note above).
RT="$APP/Contents/Resources/runtime"
"$RT/python/bin/python3.14" -m compileall -q -j 0 --invalidation-mode unchecked-hash \
  -x '/(piper|piper_tts[^/]*)/' \
  "$RT/python/lib/python3.14" "$RT/site-packages" "$RT/backend" >/dev/null 2>"$BUILD_DIR/compileall-errors.log" || true
echo "    compiled: $(find "$RT" -name '*.pyc' | wc -l | tr -d ' ') files (files Python could not compile are listed in $BUILD_DIR/compileall-errors.log)"
if find "$RT/site-packages/piper" -name '*.pyc' 2>/dev/null | grep -q .; then
  echo "piper bytecode found in the bundle; it must stay uncompiled" >&2; exit 5
fi

cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleDevelopmentRegion</key><string>en</string>
    <key>CFBundleExecutable</key><string>$BIN_NAME</string>
    <key>CFBundleIconFile</key><string>AppIcon</string>
    <key>CFBundleIdentifier</key><string>$BUNDLE_ID</string>
    <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
    <key>CFBundleName</key><string>$APP_NAME</string>
    <key>CFBundleDisplayName</key><string>$APP_NAME</string>
    <key>CFBundlePackageType</key><string>APPL</string>
    <key>CFBundleShortVersionString</key><string>$VERSION</string>
    <key>CFBundleVersion</key><string>$BUILD_NUMBER</string>
    <key>MPAGitCommit</key><string>$COMMIT$DIRTY</string>
    <key>LSMinimumSystemVersion</key><string>13.0</string>
    <key>LSApplicationCategoryType</key><string>public.app-category.productivity</string>
    <key>NSHighResolutionCapable</key><true/>
    <key>NSPrincipalClass</key><string>NSApplication</string>
    <key>NSMicrophoneUsageDescription</key>
    <string>SCYLAX uses the microphone for voice conversations in the assistant.</string>
    <key>NSSpeechRecognitionUsageDescription</key>
    <string>SCYLAX turns what you say into text so the assistant can answer you.</string>
    <key>NSAppTransportSecurity</key>
    <dict>
        <key>NSAllowsLocalNetworking</key><true/>
    </dict>
</dict>
</plist>
PLIST
plutil -lint "$APP/Contents/Info.plist" >/dev/null

echo "==> Generating app icon"
ICON_SRC="$REPO/app/icons/icon-512.png"
if [[ -f "$ICON_SRC" ]]; then
  ICONSET="$BUILD_DIR/AppIcon.iconset"
  rm -rf "$ICONSET"; mkdir -p "$ICONSET"
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" "$ICON_SRC" --out "$ICONSET/icon_${size}x${size}.png" >/dev/null
    double=$((size * 2))
    sips -z "$double" "$double" "$ICON_SRC" --out "$ICONSET/icon_${size}x${size}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
  rm -rf "$ICONSET"
else
  echo "    (no icon source at $ICON_SRC; bundle keeps the generic icon)"
fi

echo "==> Signing"
if [[ -n "${MPA_CODESIGN_IDENTITY:-}" ]]; then
  IDENTITY="$MPA_CODESIGN_IDENTITY"
else
  IDENTITY="$(security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"\(Apple Development:[^"]*\)".*/\1/p' | head -1)"
  IDENTITY="${IDENTITY:--}"
fi
# Sign nested code inside-out: every Mach-O inside the bundled runtime (libpython, .so, dylib,
# executables) gets its own signature before the app, so the bundle seal covers them. --deep alone
# is not reliable for a Python tree with hundreds of extension modules.
sign_one() {
  if [[ "$IDENTITY" == "-" ]]; then
    codesign --force --sign - "$1"
  else
    codesign --force --options runtime --timestamp=none --sign "$IDENTITY" "$1"
  fi
}
NESTED_COUNT=0
while IFS= read -r -d '' file; do
  if file -b "$file" | grep -q "Mach-O"; then
    sign_one "$file"
    NESTED_COUNT=$((NESTED_COUNT + 1))
  fi
done < <(find "$APP/Contents/Resources/runtime" -type f -print0)
echo "    signed nested Mach-O files: $NESTED_COUNT"

# Nothing may add a file to the sealed runtime while it runs. Python writes bytecode for the modules it
# loads at interpreter start, before any script can stop it, and Hermes launches helpers with a filtered
# environment. Read-only folders stop that for every process; Python skips the write without complaint.
find "$APP/Contents/Resources/runtime" -type d -exec chmod a-w {} +

if [[ "$IDENTITY" == "-" ]]; then
  codesign --force --sign - "$APP"
  SIGN_MODE="ad-hoc"
else
  codesign --force --options runtime --entitlements "$HERE/Resources/MyPersonalAssistant.entitlements" \
    --timestamp=none --sign "$IDENTITY" "$APP"
  SIGN_MODE="$IDENTITY (hardened runtime, not notarized)"
fi
codesign --verify --deep --strict "$APP"
echo "    signed: $SIGN_MODE"

echo "==> Packaging $ARTIFACT.zip"
rm -f "$BUILD_DIR/$ARTIFACT.zip"
ditto -c -k --keepParent "$APP" "$BUILD_DIR/$ARTIFACT.zip"
cat > "$BUILD_DIR/$ARTIFACT.manifest.json" <<JSON
{
  "app": "$APP_NAME",
  "bundleIdentifier": "$BUNDLE_ID",
  "version": "$VERSION",
  "build": "$BUILD_NUMBER",
  "commit": "$COMMIT$DIRTY",
  "signing": "$SIGN_MODE",
  "notarized": false,
  "builtAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)",
  "archive": "$BUILD_DIR/$ARTIFACT.zip"
}
JSON

# The zip is the build's output. A loose .app left in macos/build shows up in Launchpad and Spotlight
# as a second copy next to the installed one, and can be opened by mistake. Set MPA_KEEP_BUILD_APP=1
# to keep it (smoke-test.sh runs it from here).
if [[ "${MPA_KEEP_BUILD_APP:-0}" == "1" ]]; then
  echo "==> Built: $APP (kept: MPA_KEEP_BUILD_APP=1)"
else
  chmod -R u+w "$APP"   # the runtime's folders are read-only once signed
  rm -rf "$APP"
  echo "==> Built (the loose .app was removed; install from the zip)"
fi
echo "    archive: $BUILD_DIR/$ARTIFACT.zip"
echo "    manifest: $BUILD_DIR/$ARTIFACT.manifest.json"
echo "    install: quit the app, move the installed copy to the Trash, then"
echo "             ditto -x -k \"$BUILD_DIR/$ARTIFACT.zip\" \"\$HOME/Applications\""
