# Mac app: what is and is not done

Written 2026-12-06. Follows `platform-decision.md` (Electron around the plain React app). Code is in `packages/desktop`.

## Done

- **An Electron shell** that loads the built `packages/app` web app, unchanged. It is served from a private `opendiag://app/` address, not from `file://` and not from the internet.
- **Seven read-only calls** between the window and the car code: list adapters, connect (simulator or ENET), disconnect, scan, read faults, vehicle info (VIN, decoded offline), vehicle order. The list lives in `src/contract.ts`.
- **No clear, write, restore or backup call exists** in this build. Unknown channel names are refused. Extra fields in a call are refused. The link itself is wrapped in the read-only guard, so a bug above it still cannot send a write.
- **ENET host must be a local address** (169.254.x.x, 192.168.x.x, 10.x, 172.16-31.x, 127.x). A window cannot be pointed at the internet.
- **Window lock-down:** context isolation on, Node off in the window, sandbox on, strict content policy (nothing loads from outside, no network from the page), navigation, new windows, webviews and permission prompts all blocked, every non-app request cancelled, calls accepted only from our own page.
- **Tests** (`packages/desktop/test`) run on plain Node with no Electron: allow-list, argument checks, read-only guard, a fake ENET gateway over a real socket, and source checks on the preload and main files.
- **Scripts:** `pnpm desktop:dev` (build, then open in Electron) and `pnpm desktop:build` (build, then make an unsigned `.app` in `packages/desktop/release/`).

## Not done

- **The web app does not use the new calls yet.** The window still shows the simulator and the "not available in the browser build" rows. The preload exposes `window.opendiag`; wiring the screens to it is the next step.
- **Not tested on a real car or a real ENET adapter.** Only the simulator and the built-in fake gateway.
- **Bluetooth (OBDLink CX) is not in this build.** Core has no Bluetooth transport yet. WiFi ELM327 and DoIP exist in core but are not offered here.
- **Not signed, not notarised.** Mac will warn on first open (right-click, Open). Signing needs an Apple Developer account (99 USD a year) and then `osxSign` and `osxNotarize` options in `scripts/build.ts`, with the certificate and credentials kept in the Keychain, never in the repo. The platform decision says to say no to that fee for now.
- **No auto-update, no installer (dmg), no app icon, Apple Silicon only** (the build uses the machine's own architecture).
- **No visual check.** The built app was started and stayed running, but nobody has looked at the window yet.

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
