# OpenDiag Pro: packaging and updates

Status: built and run on the simulator only. Written 2026-12-24. Nothing here has touched a real car.

## What is built

| Piece | What it does | Where |
|---|---|---|
| `pnpm --filter @opendiag/desktop pro:package` | Builds the Pro window and main process, packs `OpenDiag Pro.app` for Apple Silicon (arm64) with `@electron/packager`, asar on, signed ad hoc only. Same input gives the same `app.asar` hash. | `packages/desktop/scripts/pro-package.ts` |
| `pro:package -- --arch x64` | The same for Intel Macs. | same |
| `pro:package -- --platform win32` | A Windows x64 folder with `OpenDiag Pro.exe`, the same switches, unsigned, no installer, default icon. Default on Windows. The `OpenDiag Pro on Windows` workflow builds it, runs the launch check and keeps it as a workflow artifact. | same, `.github/workflows/desktop-pro-windows.yml` |
| `pnpm --filter @opendiag/desktop pro:smoke` | Launches the packaged app with a hidden `--opendiag-smoke` flag (throw-away data folder, hidden window, simulator). Passes only if the window drew, the simulator answered, no console error appeared, the app exited 0 and no network socket was open in the app or any helper. | `packages/desktop/scripts/pro-smoke.ts`, `src/pro/main.ts` |
| Check for updates | A button in Settings (Simple) and Settings (Expert). Manual only. | `src/pro/update.ts`, `pro-ui/src/expert/update-check.tsx` |
| Owner-run release scripts | Sign, notarize, staple, DMG, checksum; make the release key; sign the update file. | `scripts/pro-sign-notarize.sh`, `pro-release-keygen.ts`, `pro-release-manifest.ts`; steps in [ops/pro-release.md](../ops/pro-release.md) |

**What is in the app:** compiled main process and preload, the built window, the data files the code reads (`core/data`), one `package.json`. No sources, tests, dev packages, site or app packages. About 3 MB packed in `app.asar`, 255 MB with Electron itself.

**Names:** `OpenDiag Pro`, bundle id `com.endyland.opendiag.pro` (the reverse of the project's own domain, `opendiag.endyland.com`), version from `packages/desktop/package.json`, icon reused from `icon.icns`, no new marks.

**Permissions:** the Info.plist is trimmed to one permission text, the local network one (the car's adapter is on the local network). Electron's stock camera, microphone and Bluetooth texts are removed. The entitlements file (`packages/desktop/entitlements.pro.plist`) has two keys that Electron's JavaScript engine needs and nothing else: no network-server entitlement, no sandbox exception, no file access, no library-validation exception. A test fails if a key is added.

**Sealed:** the packager closes the Electron switches Electron ships open, in the binary, before signing (`scripts/pro-fuses.ts`): the app cannot be run as a plain node program (`ELECTRON_RUN_AS_NODE`), `NODE_OPTIONS` and `--inspect` do nothing, only the sealed `app.asar` is loaded, and the archive is checked against its hash at every start (a changed archive stops the app: `ASAR Integrity Violation`). `pro:smoke` reads the switches back and proves the variable is ignored.

**Labelled:** the build writes `build-info.json` and `UNSIGNED-BUILD.txt` beside the app: ad-hoc signed, not notarized, not for release. The ad-hoc build has no hardened runtime (macOS refuses Electron's framework under it without a shared team id). The release script turns it on.

## What is owner-only

These need the owner, and the agent that wrote them did not run them:

- the Developer ID certificate and the Apple notary profile (an Apple Developer account),
- the release signing key for the update file (**creating it needs the owner's approval**; the file `update-key.ts` holds an empty placeholder until then),
- running the signing script, uploading the DMG and the update file to the website, and any change to the website or DNS (Pages and DNS changes need approval and a recorded current state, see [ops/website.md](../ops/website.md)).

Steps, Keychain item names and the `CREDENTIALS.md` row: [ops/pro-release.md](../ops/pro-release.md).

## Update policy

Decided with the owner:

1. **Manual only.** Nothing is asked of the network until the owner presses Check for updates. No timer, no check at start-up, no check from the page on load.
2. **Never silent, never installs.** The app downloads nothing and installs nothing. If a newer version exists it says "Version X available", shows plain "what changed" text and offers a button that opens the download page in the system browser. The owner installs by hand from the signed, notarized DMG.
3. **Signed files only.** The check fetches one small file from one fixed https address (`https://opendiag.endyland.com/updates/pro-latest.json`) and accepts it only if its Ed25519 signature holds under the public key built into the app. Anything wrong (network, size, shape, signature, product name, version form, download link) ends in "Could not check for updates" and nothing else happens.
4. **Not while the car is in use.** Refused, with the reason, while a real car is connected, a job, scan or read is running, an assisted job holds the car, or Real car mode is on.
5. **Nothing about the owner leaves.** A bare GET: no query, no cookies, no VIN, no car data, no identifier, the user agent `OpenDiag-update-check` (no version, no machine). Redirects are refused. The window itself still has no network (its content policy stays `connect-src 'none'`); the request is made by the main process.
6. **The download link is main's.** The window cannot name an address to open. Main opens only the https page on the project's own host that the last signed check carried.
7. **No hot patching of guard code.** Guards (the hard ceiling, the armed link, locks, jobs, the vault, the gate) change only through a reviewed release: a new signed, notarized app. There is no code-update channel.
8. **Data-only packs may update later, under the same signature rule.** If packs (fault text, coding descriptions) ever update outside a release, they must be signed by the same key, checked the same way, data only, and still pass the pack checks (checksum, blocked words) in `core/src/pack.ts`. Not built.
9. **Rollback = keep the previous version.** Every release keeps the previous DMG and its checksum on the download page. To roll back: install the previous DMG, then publish an update file that names the previous version as newest only if that is the intended state. The app never downgrades by itself (an older or equal version in the file is "Up to date").

## How it is guarded

- The check is one reviewed channel class: **network** (`pro:update-check`, `pro:update-open`) in `docs/safety/channels.json`. The gate fails if another channel reaches the update code or the browser opener, or if a network channel reaches arming code.
- Requirements SR-107 (when a check may run), SR-108 (what is sent and what is believed), SR-109 (what the packaged app asks for). Hazard H-049. Tests are tagged with those ids in `packages/desktop/test/pro-update.test.ts`. The signature check and the placeholder key are class A files; mutants M-079 to M-081 break them.
- A scan (`C-FETCH-CALL`) lists every file that calls `fetch`; `update.ts` is the only app file on it.
- The golden wire is unaffected: no frame is built or sent by any of this.
- **Test keys only in tests.** The tests make a throw-away Ed25519 key in memory. No real key exists in the repo or has been made.

## Known limits

- The real release key does not exist, so in this build the button answers "Update checks are not set up in this build yet" and sends nothing.
- The update file is not hosted yet. Nothing has been fetched from the live site.
- Ad-hoc signed only: macOS will warn on first open. Signing and notarization have never been run (no certificate).
- The packaged app was launched and smoke-checked on one Mac: arm64 natively, and the Intel build under Rosetta. It has not run on an Intel Mac.
- Windows: a build counts as working only after the workflow's launch check passes on a Windows runner. No installer, not signed, never used with a car or adapter on Windows.
- A stolen release key could sign a bad update file; the owner would still choose to install, and guards change only through a reviewed release.
