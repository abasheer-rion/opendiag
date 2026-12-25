# Mac app: what is and is not done

Written 2026-12-06, updated the same day when the screens were wired to the Mac app calls. Follows `platform-decision.md` (Electron around the plain React app). Code is in `packages/desktop`.

## Done

- **An Electron shell** that loads the built `packages/app` web app, unchanged. It is served from a private `opendiag://app/` address, not from `file://` and not from the internet.
- **Eight read-only calls** between the window and the car code: list adapters, connect (demo car, basic simulator or ENET with address and port), disconnect, scan (whole range or a slice, so the screen can show progress), read faults (any module the scan finds), vehicle info (VIN, decoded offline), vehicle order (pretend cars only), live data. The list lives in `src/contract.ts`.
- **Live data is a short allow-list** of seven plain gauges (engine speed, road speed, coolant, voltage, load, throttle, intake air). Any other value is refused, and only the standard read-current-value request is sent.
- **The screens use these calls.** In the Mac app the page picks an adapter (demo car, basic simulator, ENET host and port; Bluetooth and ELM327 are listed as not available), connects, shows the VIN, make and year, the chassis candidate and vehicle order (pretend cars only), runs a full module scan with a progress line and fault counts, lists each module's faults in plain words, and shows live data. A read-only banner is on every screen. Errors say what happened: adapter not found, adapter refused, link lost, car refused the read.
- **One adapter layer** (`packages/app/src/data/source.ts`): screens talk to a `DiagSource`. In a browser (no `window.opendiag`) that is the in-page simulator, unchanged, with its readiness, settings and backup screens. In the Mac app it is `desktop-source.ts`, which only uses `window.opendiag`. Readiness, settings, backups and freeze frames are not offered in the Mac app yet and show as not available.
- **No clear, write, restore or backup call exists** in this build. Unknown channel names are refused. Extra fields in a call are refused. The link itself is wrapped in the read-only guard, so a bug above it still cannot send a write.
- **ENET host must be a local address** (169.254.x.x, 192.168.x.x, 10.x, 172.16-31.x, 127.x). A window cannot be pointed at the internet.
- **Window lock-down:** context isolation on, Node off in the window, sandbox on, strict content policy (nothing loads from outside, no network from the page), navigation, new windows, webviews and permission prompts all blocked, every non-app request cancelled, calls accepted only from our own page.
- **Tests** (`packages/desktop/test`) run on plain Node with no Electron: allow-list, argument checks, read-only guard, a fake ENET gateway over a real socket, and source checks on the preload and main files.
- **Scripts:** `pnpm desktop:dev` (build, then open in Electron) and `pnpm desktop:build` (build, then make an unsigned `.app` in `packages/desktop/release/`).

## Not done

- **Readiness, settings, backups and freeze frames are browser-simulator only.** They need more read-only calls first.
- **A real car's vehicle order is not read.** The method is unconfirmed, so the Mac app never asks a real car for it and says so on screen.
- **Not tested on a real car or a real ENET adapter.** Only the simulator and the built-in fake gateway.
- **Bluetooth (OBDLink CX) is not in this build.** Core has no Bluetooth transport yet. WiFi ELM327 and DoIP exist in core but are not offered here.
- **Not signed, not notarised.** Mac will warn on first open (right-click, Open). Signing needs an Apple Developer account (99 USD a year) and then `osxSign` and `osxNotarize` options in `scripts/build.ts`, with the certificate and credentials kept in the Keychain, never in the repo. The platform decision says to say no to that fee for now.
- **No auto-update, no installer (dmg), no app icon, Apple Silicon only** (this is the read-only app. OpenDiag Pro has its own packaging, a manual signed update check and a release runbook: [design/pro-packaging-and-updates.md](../design/pro-packaging-and-updates.md)) (the build uses the machine's own architecture).
- **Visual check done only in this build's own window**, driven over the debug port: connect screen, demo car, vehicle, modules, faults, live data and an ENET refusal were all loaded and read. The scan progress bar was too quick on the simulator to catch in a screenshot. Never run against a real adapter.

## Running it

```
pnpm install
pnpm desktop:dev      # build and open
pnpm desktop:build    # build and make an unsigned .app
pnpm --filter @opendiag/desktop compile   # compile only, no Electron needed
```

Electron 45 downloads its program on first use, not at install, so CI installs fetch nothing extra. If a future version downloads at install, set `ELECTRON_SKIP_BINARY_DOWNLOAD=1` for the install step. `pnpm desktop:build` and `desktop:dev` do fetch Electron (about 100 MB, once, cached).

## Why the preload names its channels in plain text

A sandboxed preload can only load `electron`, so it cannot import the shared list. Each call names its channel as a literal, and a test checks the set of literals equals the allow-list.

## Errors

The main process sends only a short message. `packages/app/src/data/errors.ts` turns it into one plain sentence (adapter refused, not found, link lost, not connected, car refused). Tests cover each.
