#!/usr/bin/env bash
# OWNER-RUN. Signs, notarizes and staples OpenDiag Pro, then makes a signed DMG and its checksum.
#
#   packages/desktop/scripts/pro-sign-notarize.sh "<path to OpenDiag Pro.app from pro:package>" "<empty output folder>"
#
# Reads three things from the macOS Keychain, by name, and refuses to run if any is missing. It never prints them and never takes
# them as arguments:
#   opendiag-pro-signing-identity   generic password item whose value is the exact name of the "Developer ID Application" certificate
#                                   (the certificate and its private key sit in the login keychain)
#   opendiag-pro-notary             notarytool keychain profile (made once with: xcrun notarytool store-credentials opendiag-pro-notary)
# The release signing key for the update file is a separate step: pro-release-manifest.ts.
# Nothing here was run by the agent that wrote it: it needs the owner's certificate. Steps and rollback: docs/ops/pro-release.md.
set -euo pipefail

ID_ITEM="opendiag-pro-signing-identity"
NOTARY_PROFILE="opendiag-pro-notary"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENT="$HERE/../entitlements.pro.plist"

refuse() { echo "REFUSED: $1" >&2; exit 2; }

APP="${1:-}"; OUT="${2:-}"
[[ -n "$APP" && -n "$OUT" ]] || refuse "usage: pro-sign-notarize.sh <OpenDiag Pro.app> <empty output folder>"
[[ -d "$APP/Contents" ]] || refuse "not an app folder: $APP"
[[ -f "$ENT" ]] || refuse "entitlements file is missing: $ENT"
[[ "$(uname)" == "Darwin" ]] || refuse "this runs on a Mac"
if [[ -e "$OUT" ]] && [[ -n "$(ls -A "$OUT" 2>/dev/null)" ]]; then refuse "output folder is not empty: $OUT"; fi

# 1. The identity and the notary profile must exist. Missing means stop, before anything is changed.
IDENTITY="$(security find-generic-password -s "$ID_ITEM" -w 2>/dev/null)" || refuse "Keychain item '$ID_ITEM' is missing. Create the certificate and the item first (docs/ops/pro-release.md, step 1)."
[[ -n "$IDENTITY" ]] || refuse "Keychain item '$ID_ITEM' is empty."
security find-identity -v -p codesigning | grep -qF "$IDENTITY" || refuse "no valid code-signing certificate named in '$ID_ITEM' is in your keychains."
xcrun notarytool history --keychain-profile "$NOTARY_PROFILE" >/dev/null 2>&1 || refuse "notarytool profile '$NOTARY_PROFILE' is missing or not accepted by Apple (docs/ops/pro-release.md, step 2)."

mkdir -p "$OUT/stage"
NAME="OpenDiag Pro.app"
VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")"
BUILD_ARCH="$(lipo -archs "$APP/Contents/MacOS/OpenDiag Pro")"
ditto "$APP" "$OUT/stage/$NAME"
S="$OUT/stage/$NAME"

# 2. Sign inside out, hardened runtime, secure timestamp, the same two entitlements as the ad-hoc build. Not --deep: every part by hand.
sign() { codesign --force --options runtime --timestamp --entitlements "$ENT" --sign "$IDENTITY" "$1"; }
# Every loose Mach-O file first (libraries and the stand-alone helpers inside frameworks, like the crash handler): Apple rejects a
# release with any one of them unsigned. Then the framework and helper bundles, then the app.
while IFS= read -r -d '' f; do if file -b "$f" | grep -q 'Mach-O'; then sign "$f"; fi; done < <(find "$S/Contents/Frameworks" -type f \( -perm +111 -o -name '*.dylib' -o -name '*.so' \) -print0)
while IFS= read -r -d '' f; do sign "$f"; done < <(find "$S/Contents/Frameworks" -maxdepth 3 -type d -name '*.framework' -print0)
while IFS= read -r -d '' f; do sign "$f"; done < <(find "$S/Contents/Frameworks" -maxdepth 1 -type d -name '*.app' -print0)
sign "$S"
codesign --verify --deep --strict --verbose=2 "$S"

# 3. Notarize the app (Apple scans it; --wait blocks until the verdict), then staple the ticket so it opens offline.
ditto -c -k --keepParent "$S" "$OUT/notarize-app.zip"
xcrun notarytool submit "$OUT/notarize-app.zip" --keychain-profile "$NOTARY_PROFILE" --wait
xcrun stapler staple "$S"
xcrun stapler validate "$S"
spctl --assess --type execute --verbose=2 "$S"

# 4. DMG: the app and a link to Applications. Signed, notarized, stapled.
mkdir -p "$OUT/dmg-src"
ditto "$S" "$OUT/dmg-src/$NAME"
ln -s /Applications "$OUT/dmg-src/Applications"
DMG="$OUT/OpenDiag-Pro-$VERSION-$BUILD_ARCH.dmg"
hdiutil create -volname "OpenDiag Pro $VERSION" -srcfolder "$OUT/dmg-src" -ov -format UDZO "$DMG"
codesign --force --timestamp --sign "$IDENTITY" "$DMG"
xcrun notarytool submit "$DMG" --keychain-profile "$NOTARY_PROFILE" --wait
xcrun stapler staple "$DMG"
xcrun stapler validate "$DMG"

# 5. Checksum, to publish beside the download.
( cd "$OUT" && shasum -a 256 "$(basename "$DMG")" > "$(basename "$DMG").sha256" && cat "$(basename "$DMG").sha256" )
rm -rf "$OUT/dmg-src" "$OUT/notarize-app.zip"
echo "Done. Next: sign the update file (pro-release-manifest.ts), upload the DMG and the update file, test on a second Mac. Keep the previous DMG: it is the rollback."
