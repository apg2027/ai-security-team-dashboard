#!/usr/bin/env bash
# Build a native window for the single source dashboard at localhost:8898.
# The app contains no second backend, Hermes gateway, or voice runtime.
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

echo "==> Compiling source dashboard window"
swift build -c release --package-path "$HERE"
BIN_DIR="$(swift build -c release --package-path "$HERE" --show-bin-path)"

echo "==> Assembling $APP"
if [[ -d "$APP" ]]; then chmod -R u+w "$APP"; fi
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN_DIR/$BIN_NAME" "$APP/Contents/MacOS/$BIN_NAME"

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
    <key>NSMicrophoneUsageDescription</key><string>SCYLAX uses the microphone for voice conversations in the assistant.</string>
    <key>NSSpeechRecognitionUsageDescription</key><string>SCYLAX turns what you say into text so the assistant can answer you.</string>
    <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict>
</plist>
PLIST
plutil -lint "$APP/Contents/Info.plist" >/dev/null

ICON_SRC="$REPO/app/icons/icon-512.png"
if [[ -f "$ICON_SRC" ]]; then
  ICONSET="$BUILD_DIR/AppIcon.iconset"
  rm -rf "$ICONSET"
  mkdir -p "$ICONSET"
  for size in 16 32 128 256 512; do
    sips -z "$size" "$size" "$ICON_SRC" --out "$ICONSET/icon_${size}x${size}.png" >/dev/null
    double=$((size * 2))
    sips -z "$double" "$double" "$ICON_SRC" --out "$ICONSET/icon_${size}x${size}@2x.png" >/dev/null
  done
  iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
  rm -rf "$ICONSET"
fi

IDENTITY="${MPA_CODESIGN_IDENTITY:-$(security find-identity -v -p codesigning 2>/dev/null | sed -n 's/.*"\(Apple Development:[^"]*\)".*/\1/p' | head -1)}"
IDENTITY="${IDENTITY:--}"
if [[ "$IDENTITY" == "-" ]]; then
  codesign --force --sign - "$APP"
  SIGN_MODE="ad-hoc"
else
  codesign --force --options runtime --entitlements "$HERE/Resources/MyPersonalAssistant.entitlements" \
    --timestamp=none --sign "$IDENTITY" "$APP"
  SIGN_MODE="$IDENTITY (hardened runtime, not notarized)"
fi
codesign --verify --deep --strict "$APP"

echo "==> Packaging $ARTIFACT.zip"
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
  "sourceDashboard": "http://127.0.0.1:8898/",
  "archive": "$BUILD_DIR/$ARTIFACT.zip"
}
JSON

if [[ "${MPA_KEEP_BUILD_APP:-0}" == "1" ]]; then
  echo "==> Built: $APP"
else
  rm -rf "$APP"
fi
echo "==> Archive: $BUILD_DIR/$ARTIFACT.zip"
