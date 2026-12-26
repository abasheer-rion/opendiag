# Capture session runbook (plain words)

One command does the whole car session. It reads, saves everything to a private folder, and (only if you ask, and only at the very end) clears faults once.

Read `docs/archive/plan/research-sprint.md` section 4.1 (safety rules) first. This page is only the steps.

## Before the car

1. Close every other car app on every phone and tablet. No bootmod3, no BimmerCode.
2. Make sure the repo is on `main` with nothing changed. Do not pull or edit code during the session.
3. Pick a NEW private folder outside the repo, for example `~/Projects/opendiag-captures-private/2026-11-24-capA`. The tool creates it (owner-only access). It refuses a folder inside any git repo or one that already has files.
4. Practice once with no car: `pnpm cli session --out ~/Projects/opendiag-captures-private/practice1`. This uses the built-in simulator. Delete the practice folder when done.

## Check the connection first (find and doctor)

Do this after step 2 of "In the car" and before the session. Both only read. Neither is verified on a real adapter yet.

```
pnpm cli find                              # which address is the adapter?
pnpm cli doctor --adapter enet:ADDRESS     # or enet:auto
```

- `find` sends one discovery message on each network the laptop is on. It never scans the subnet. If nothing answers, give the address yourself. The discovery bytes are a guess from public pages, so silence does not mean the adapter is broken.
- `doctor` runs five checks in order: network, adapter found, port open, car answers one read, link quality (10 short pings). It stops at the first failure and gives one fix.
- It reads the VIN identifier from the gateway (or the engine module) to see that the car answers. It does not print or save it.
- "Port refused" or "closed at once" may mean another app (bootmod3, BimmerCode) is holding the adapter. That is a possibility, not a proven cause.
- Do not start the session until there is no `FAIL`.

`session` also takes `--adapter enet:auto`. The session never reconnects: a dropped link still prints `STOPPED`.

## In the car

1. Measure the battery. Write the number down. Start only at 12.4 V or more. Connect a maintainer if you have one.
2. Plug the WiFi adapter in. Ignition on, engine off. Wait 30 seconds. Join the adapter's WiFi on the laptop.
3. Optional: start the packet capture from section 4.3 step 5 in another terminal.
4. Run the read-only session (replace the address with the adapter's; add the clear flags from the next section if you want the clear):

```
pnpm cli session --adapter enet:ADDRESS --out ~/Projects/opendiag-captures-private/2026-11-24-capA --idle 300 --backup
```

   It prints one line per step, and a progress line during the module scan. It says up front how long the scan can take (at most 1 min 44 s). With the 5 minute idle gap, car time is capped at 10 minutes: past the limit it skips optional reads and says so. Typing `CLEAR` is your own time on top. Do not touch anything else while it runs.

5. If it prints `STOPPED`, it has already saved what it had. Turn the ignition off, wait 30 seconds, unplug, write down what happened. Do not retry the same day. Do not clear.

Optional: add `--family E`, `F` or `G` (your car's generation) to narrow the module names. It changes only what is shown and saved, not what is sent. `session.json` also keeps the maker and model year read from the VIN, never the VIN or its serial number.

## The one-time clear (last, optional)

Add three flags to the same command if you want the clear. Nothing is cleared until the very end, after the faults are saved and you type `CLEAR`.

```
pnpm cli session --adapter enet:ADDRESS --out ~/Projects/opendiag-captures-private/2026-11-24-capA --idle 300 --backup --clear-target 0x12 --battery-volts 12.6 --yes-clear
```

Use the real battery number you measured just before. When the run reaches the end it shows how many faults it will clear and waits. Look at the car first: no new warning lamp, no odd cluster behaviour. Type `CLEAR` and Enter to go ahead. Anything else cancels and nothing is sent. It clears the one module you named, then reads its faults once more.

It will refuse, and send nothing, if: no battery number or under 12.4, `--yes-clear` missing, the target is not exactly one module, the run stopped early, the module did not answer the scan, its saved fault list is empty, or you did not type `CLEAR`. A refusal is not a problem. Read the message.

The flags are checked before anything is sent to the car, so a typo shows up straight away. The saved faults, the module check and the typed word are checked at the end.

## What to expect

- `vin`, `dtc`, `pids`, `scan` (239 quick pings, 0x00 to 0xEF without 0xDF), `did`, `probe` (32 reads on up to 5 modules), then `vin_2` and `scan_2` (pings only the modules that answered), the idle gap, `vin_after_idle`.
- A ping is "tester present" only, one at a time. Addresses 0xDF (all modules at once) and 0xF0 to 0xFF (testers) are never sent.
- Modules found outside 0x10 to 0x7F are listed but only ever pinged. Nothing is read from them and they cannot be cleared.
- `--quick` scans the old 0x10 to 0x7F range. `--range 0x00-0x3f` scans just that. `--idle` plus the scan must fit in the 10 minutes.
- If modules that answered go silent, or the connection closes, the scan stops and the run prints `STOPPED`.
- Failed steps do not always stop the run. A module saying "not supported" is normal. It stops on: a lost connection, no answer to the first VIN or fault read, or an odd refusal such as "busy", "conditions not correct" or "voltage" from the car.
- `--backup` saves identification data only (part and software numbers and similar). We do not yet know the real coding identifiers, so this is not a coding backup.

## What is in the folder

| File | What it is | Shareable? |
|---|---|---|
| `session.json` | Every step with timing in ms, module list, counts, errors | Yes after you read it (no VIN, no address) |
| `session.shareable.odtrace` | The request and answer trace with VINs hashed and addresses removed | Yes after you read it |
| `session.odtrace` | Raw trace, has the real VIN | Never |
| `dtc.json` | Faults, saved first | Never (private) |
| `order.json` | Vehicle order read, has the VIN (only if you ran the optional step) | Never |
| `clear.json` | Faults before and after the clear | Never (private) |
| `backups/` | Identification backups, has the VIN | Never |
| `salt.private` | Secret used for the hashes | Never |

Keep the whole folder private. Do not back it up to a shared cloud folder.

## Optional: read the vehicle order (read-only)

Only if you want to test the vehicle order read (see [rd11](rd11-vehicle-order.md)). The method is **unconfirmed**: no public source gives the identifier, so you must supply the module address and identifier from a lawful capture of your own tool talking to your own car. Nothing is guessed or swept. Run it after the session, with the car still connected and the battery held:

```bash
pnpm cli order --adapter enet:ADDRESS --target 0xNN --did 0xNNNN --out ~/Projects/opendiag-captures-private/2026-11-24-capA
```

- It sends one read request (and one VIN read) to one module, and writes `order.json` into the session folder (private, mode 600, never overwritten).
- A refusal or silence is a valid result: it is printed and saved. Do not retry with other identifiers.
- `order.json` holds the VIN and the raw reply. Never share it. Practice first with `--adapter sim`.
- Tell me in chat: did it answer, how long was the reply, did the date match the door sticker month, did the chassis match.

## What to send back

Tell me in chat (no VIN, no WiFi name, no address):
- Battery voltage at start, middle and end, and whether a maintainer was connected.
- Whether the run finished or printed `STOPPED` (and the line).
- Any new warning lamp, cluster behaviour or smell.
- Whether you ran the clear, and what `dtc` showed afterwards.

Then say yes in chat and I will read `session.json` and `session.shareable.odtrace` from the folder you point me to. Do not paste or upload the other files.
