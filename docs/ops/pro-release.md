# OpenDiag Pro: releasing the Mac app

Owner steps. The agent that wrote the scripts did not run any signing or notarization step: they need your certificate and Apple account. Design and policy: [design/pro-packaging-and-updates.md](../design/pro-packaging-and-updates.md).

Rules that apply (dev-box): never print or commit a secret; keys live in the Keychain; every key has a row in `~/.claude/CREDENTIALS.md`; ask before creating, rotating or deleting a key; record current DNS and Pages settings before changing them.

## 0. Build the app to sign

```
pnpm install
pnpm --filter @opendiag/desktop pro:package            # arm64, ad-hoc signed, in packages/desktop/release-pro/
pnpm --filter @opendiag/desktop pro:smoke              # must print SMOKE OK
```

Intel: `pnpm --filter @opendiag/desktop pro:package -- --arch x64` (downloads Electron's x64 build; ship a separate DMG). Check it with `pro:smoke -- --app "release-pro/OpenDiag Pro-darwin-x64/OpenDiag Pro.app"` (runs under Rosetta on Apple silicon).

Windows: run the `OpenDiag Pro on Windows` workflow and download its artifact. It is unsigned and has no installer. These owner steps cover the Mac only.

Bump the version first in `packages/desktop/package.json` (three plain numbers, for example `0.2.0`, or a beta such as `0.1.0-beta.1`). Release files in `pro-latest.json` carry plain numbers only; a beta app counts as older than the plain release with the same numbers.

## 1. Developer ID certificate (owner approval, Apple account)

1. Join the Apple Developer Program (paid, yearly). Not done yet.
2. In Xcode or the Apple developer site make a **Developer ID Application** certificate for this Mac. The certificate and its private key land in your login keychain.
3. Store its exact name (not a secret) so the script can find it:

```
security add-generic-password -a opendiag -s opendiag-pro-signing-identity -w "Developer ID Application: <Your Name> (<TEAMID>)"
```

4. Add a row to `~/.claude/CREDENTIALS.md` (template):

| name | service | account | purpose | location | scope | created | expiry |
|---|---|---|---|---|---|---|---|
| Developer ID Application certificate | Apple Developer | (your Apple ID) | signs OpenDiag Pro and its DMG | login keychain; item `opendiag-pro-signing-identity` holds its name | code signing only | (date) | (certificate expiry date, about 5 years) |

## 2. Notarization profile (owner approval)

Make an app-specific password at appleid.apple.com, then let `notarytool` keep everything in the Keychain:

```
xcrun notarytool store-credentials opendiag-pro-notary
```

It asks for the Apple ID, team id and password, and stores them as the Keychain profile `opendiag-pro-notary`. Add a `CREDENTIALS.md` row: name `opendiag-pro-notary`, service Apple notary service, purpose notarize OpenDiag Pro, location login keychain, scope notarization only, created, expiry (the password does not expire, revoke it at appleid.apple.com to rotate).

## 3. Sign, notarize, staple, DMG, checksum

```
packages/desktop/scripts/pro-sign-notarize.sh \
  "packages/desktop/release-pro/OpenDiag Pro-darwin-arm64/OpenDiag Pro.app" \
  "$HOME/opendiag-release/0.2.0-arm64"          # must be empty or new
```

It refuses, before changing anything, if the identity item, the certificate or the notary profile is missing, or the output folder is not empty. Then it signs every part inside out with the hardened runtime and the entitlements file, notarizes the app, staples it, builds the DMG (app plus an Applications link), signs, notarizes and staples the DMG, and writes `OpenDiag-Pro-<version>-<arch>.dmg.sha256` with `shasum -a 256`. Check on a second Mac: open the DMG, drag, launch, no warning other than "downloaded from the internet". `spctl --assess --type execute -v "OpenDiag Pro.app"` must say `accepted, source=Notarized Developer ID`.

## 4. The release key for the update file (owner approval, one time)

The app trusts one public key, built in at `packages/desktop/src/pro/update-key.ts` (empty until you approve this step). Create it only after you say yes:

```
node packages/desktop/scripts/pro-release-keygen.ts
```

The private half goes straight into the Keychain item `opendiag-pro-release-ed25519` and is not printed. The public half is printed once: paste it into `update-key.ts`, ship that as a reviewed change (class A file: needs a review record), then build, sign and release the app that contains it. Apps built before that cannot check for updates. Add the `CREDENTIALS.md` row the script prints (name, service OpenDiag Pro updates, purpose signs `pro-latest.json`, location Keychain, scope one small JSON file, created, expiry none: rotate by shipping a new app with a new public key).

A key seen in a chat or screenshot counts as exposed: make a new one.

## 5. Release manifest (the update file)

After the DMG is uploaded and its page is live:

```
security find-generic-password -s opendiag-pro-release-ed25519 -w | \
  node packages/desktop/scripts/pro-release-manifest.ts --version 0.2.0 \
  --notes "Plain words about what changed." --out "$HOME/opendiag-release/pro-latest.json"
```

The key goes in on stdin only. The script refuses if the key does not match the one in the app, and it proves the app would accept the file. Format: `{"payload": base64 of {product, version, released, notes, download}, "signature": base64}`. `download` must be an https page on `opendiag.endyland.com`.

Host it at exactly `https://opendiag.endyland.com/updates/pro-latest.json` and the DMG and checksum on the download page. The site is on Cloudflare Pages ([website.md](website.md)): a new path in the existing site needs no DNS change, but uploading is a public change, so the owner does it. Record the Pages state first if anything beyond a file is touched.

Publish the checksum next to the DMG so a download can be checked by hand: `shasum -a 256 -c OpenDiag-Pro-0.2.0-arm64.dmg.sha256`.

## 6. Rollback

- Keep the previous DMG, its `.sha256` and the previous `pro-latest.json` in `~/opendiag-release/<version>-<arch>/`. Never delete them in the same step as publishing a new one.
- A bad release: put the previous DMG back on the download page and re-upload the previous `pro-latest.json`. People on the bad version see "Up to date" (the app never downgrades itself); they install the previous DMG by hand from the page. Say so on the page.
- A bad update file: upload the previous file. The app only trusts files signed by the release key.
- A lost or exposed release key: ask before rotating. Make a new key, ship an app with the new public key, and stop signing with the old one. Old apps keep trusting the old key until they are replaced: tell people to install the new DMG by hand.
- Guard code is never fixed by an update file: only by a new reviewed, signed, notarized app.

## 7. Beta download (unsigned, no Apple account)

Until step 1 is done, the Mac app is shared as an ad-hoc signed zip on a GitHub pre-release (the file is too big for a Cloudflare Pages file). The site page `/download/` links to it and shows its size and sha256.

```
pnpm --filter @opendiag/desktop pro:package && pnpm --filter @opendiag/desktop pro:smoke
ditto -c -k --sequesterRsrc --keepParent "packages/desktop/release-pro/OpenDiag Pro-darwin-arm64/OpenDiag Pro.app" ~/opendiag-release/OpenDiag-Pro-0.1.0-beta.1-mac-arm64.zip
node scripts/update-download-page.ts ~/opendiag-release/OpenDiag-Pro-0.1.0-beta.1-mac-arm64.zip   # rewrites packages/site/src/data/download.ts
```

Upload that exact zip to a pre-release tagged `pro-v<version>` in `abasheer-rion/opendiag`, then publish the site. Rebuilding makes a new zip with a new hash (zip timestamps), so re-run the script after every rebuild and never upload a different zip than the one hashed. Add the version to `packages/site/src/data/app-notes.ts` too (a test fails until you do). `node scripts/update-download-page.ts <zip> --check` says whether the page matches.

What macOS does with it (the app is ad-hoc signed: `spctl --assess` says `rejected`, with or without the download mark): a file downloaded in a browser carries `com.apple.quarantine`, so first launch shows a block message. Works on current macOS: System Settings, Privacy & Security, Open Anyway. Control-click, Open works on macOS 13 and 14 only. `xattr -dr com.apple.quarantine` is the user's own choice. The block message itself was not seen on screen by the agent that wrote this.
