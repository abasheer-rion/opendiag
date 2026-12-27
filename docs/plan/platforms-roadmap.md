# Platforms roadmap: Mac, Windows, phone

Owner direction (2026-12-06): Mac app first, then Windows, then a phone app (Android or iPhone) in its later form. This adds to [platform-decision.md](platform-decision.md); it does not replace it.

## Order

| # | Platform | What it is | State |
|---|---|---|---|
| 1 | Mac | Electron wrapper over the plain React app, read-only | Built, unsigned. Screens being wired to the car. |
| 2 | Windows | Same Electron app, built for Windows | CI build and start check added, not yet proven. No installer. |
| 3 | Android | Same React app in Capacitor, native Bluetooth and Wi-Fi pieces | Not started |
| 4 | iPhone | Same as Android, Bluetooth Low Energy adapters only | Not started, needs a fee decision |

## Windows

- Same code as the Mac app. Work: a Windows build job in CI, an installer, a smoke test that the app starts.
- ENET over Wi-Fi should work as is. Bluetooth depends on the native add-on building on Windows (untested).
- Cannot be run on the owner's Macs. Needs a Windows machine or the CI runner; treat as untested until someone launches it.
- Unsigned installers trigger SmartScreen warnings. Signing needs a paid certificate; later, not now.
- So far: `.github/workflows/desktop-windows.yml` builds an unsigned app folder (not an installer) and runs `packages/desktop/scripts/app-smoke.ts`, which starts it and reads the demo car. It runs when `packages/desktop` changes or by hand, and is not a required check. Only a passing run on the Windows runner shows that it works.
- Done when: CI builds an installer on a Windows runner and the app starts there with the simulator.

## Phone (Android first, iPhone after)

- Reuse the shared core and the plain screens. Native pieces only for: Bluetooth Low Energy link, Wi-Fi TCP/UDP to the ENET adapter, file storage for backups.
- Read-only first, same as desktop. No clear or write on a phone until the bench rules are met on desktop.
- iPhone supports Bluetooth Low Energy adapters (the OBDLink CX) but not older Bluetooth Classic ELM327 clones.
- iPhone needs an Apple Developer account ($99 per year) to install outside a cable build. This conflicts with the $200 cash goal in decisions.md; **owner decision needed before iPhone work starts.** Android can sideload with no fee.
- Open question: do phone Wi-Fi rules allow talking to the ENET adapter while it holds no internet? (Both platforms may drop the link; test early.)
- Done when: Android build connects to the simulator and a Wi-Fi adapter, shows vehicle, modules and faults, read-only.

## Not now

- App store listings, auto-update, code signing and notarising (all need paid accounts).
- Any write or clear feature on any platform beyond the guarded bench-only lab.
