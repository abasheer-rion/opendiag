# Scanning: what open-source tools do that we can learn from

Research note, 2026-12-18. Ideas only, restated in our words. No code or text copied from any tool. Licences were read from each project's repository page on this date; anything not confirmed is marked (unverified). Not legal advice. See also `open-source-landscape-and-legal.md`.

Rule used here: MIT, BSD and Apache-2.0 code may be reused with its notice kept. GPL, LGPL, AGPL and non-commercial licences mean ideas only, written clean-room, never copied.

## Tools, licences and the idea each one gives us

| Tool | Licence | Robustness idea | Reuse |
|---|---|---|---|
| python-udsoncan https://github.com/pylessard/python-udsoncan , docs https://udsoncan.readthedocs.io/en/latest/udsoncan/client.html | MIT (read) | Two waits: P2 for the first answer (default 1 s), P2* after a "response pending" (default 5 s), plus one overall request limit. Optional use of the timings the module reports when a session opens. A hook that runs on every pending answer, used to send tester present. | May reuse; we only took the idea |
| python-can-isotp https://github.com/pylessard/python-can-isotp , docs https://can-isotp.readthedocs.io/en/latest/isotp/implementation.html | MIT (read) | Block size and separation time honoured by the sender, 0xF1-0xF9 meaning 100-900 microseconds, a cap on "wait" frames, a timeout on waiting for flow control and another on waiting for the next data frame. | May reuse; we only took the idea |
| ELM327-emulator https://github.com/Ircama/ELM327-emulator | CC BY-NC-SA 4.0 per its badge (licence file not read) | Models adapter quirks: echo, spaces, slow-typed input, "SEARCHING...", configurable NO DATA / UNABLE TO CONNECT, UDS timers. Good model for our simulated adapter. | Non-commercial: ideas only |
| python-OBD https://github.com/brendan-w/python-OBD | GPL-2.0 | Auto-connect, and a "slow mode" for Bluetooth adapters that need a long timeout. | Ideas only |
| ddt4all https://github.com/cedricp/ddt4all | GPL-3.0-or-later | Per-adapter defaults for timeout and flow control. Baud fallback for clones. A quick presence probe before a long wait. One lock around every serial exchange. | Ideas only |
| can-utils https://github.com/linux-can/can-utils | Licence not stated on the page; repo has a LICENSES folder (unverified) | Separate send, dump and sniff tools for ISO-TP, and a performance view. Useful as an outside check on our own captures. | Run as an outside tool only |
| SavvyCAN https://github.com/collin80/SavvyCAN (the URL I tried first returned 404) | MIT per our earlier note (not re-read) | Capture and replay of frames; good for checking what we send. | Interop only |
| Scapy automotive (HSFZ docs) https://scapy.readthedocs.io/en/latest/api/scapy.contrib.automotive.bmw.hsfz.html | GPL-2.0 (unverified) | Describes the BMW ENET frame layout. We already cite it in `scan.ts`. | Ideas only |
| ELM327 datasheet https://www.elmelectronics.com/wp-content/uploads/2016/07/ELM327DS.pdf | Vendor document | Source for AT ST (wait in 4 ms steps, max 0xFF), adaptive timing, and the adapter's own error words. The fetch tool could not read the PDF, so the facts below that cite it come from earlier knowledge (unverified this session). | Facts only |
| EdiabasLib, OpenDiagnostic, OBDSim, Scantool.net, ODX/OTX material | GPL-3.0 / various | Not re-read this session. Covered in `open-source-landscape-and-legal.md`. | Ideas only |

Not confirmed from a primary source this session (unverified): that "v1.5" is the version nearly all clones print, and that clones often fail the AT@1 description command. Both are community knowledge. We use them as a hint and a warning, never as a block.

## What we already did before this note

- ENET/HSFZ link: response pending with a cap of 100 and a 5 s patience, an overall deadline, alive checks, tester present for open sessions, half-open detection, scan link checks (`packages/core/src/link.ts`, `scan.ts`).
- Scan: one ping per address, silent addresses never counted, link-lost detection, excluded tester addresses.

## Gaps, ranked by value

| # | Gap | Why it matters | Status |
|---|---|---|---|
| 1 | ELM327 path ignored "response pending". A module that printed one first looked like it had failed. | Slow modules (and many on a clone) answer late. | Done |
| 2 | ELM327 path let the adapter cut waiting at its 200 ms default, whatever we asked for. | Slow modules vanished from scans. | Done: wait follows the request timeout |
| 3 | Busy-adapter errors (buffer full, bus busy, CAN error) were instant failures. | One bad frame lost a read. | Done: reads retried twice; a write is never sent again |
| 4 | No warning for a likely clone adapter. | Owners blame the app for a weak adapter. | Done: the adapter object carries a plain warning; no screen shows it yet; it never blocks |
| 5 | ISO-TP sender side had no block size, separation time, wait or overflow rules; receiver accepted odd first frames and could not notice a stall. | Needed the day we talk raw CAN (J2534, SocketCAN) instead of an adapter that does this for us. | Done as pure functions; not wired to a raw CAN link yet because we have none |
| 6 | Tester present for sessions on the ELM327 path. | Long reads in a non-default session can fall back. | Not done. Needs the adapter's command queue and a live test; left out on purpose |
| 7 | Use the timings a module reports at session start (P2, P2*). | Per-module tuning without guessing. | Not done |
| 8 | Quick presence probe, then the full wait only for modules that answered. | Faster full scans on a bus with many silent addresses. | Not done; ENET already uses short pings |
| 9 | Functional (broadcast) probe to learn which modules exist before addressing each one. | Fewer pings. | Not done; behaviour differs by car and gateway (unverified) |
| 10 | Baud fallback and per-adapter profiles. | Clones on odd speeds. | Partly there: the site tries several speeds |

## What changed in code

- `packages/core/src/elm327.ts`: skips pending lines before the real answer; a reply that is only "pending" is asked again up to two more times, reads only; busy-adapter errors retried for reads only; adapter wait (AT ST) follows the request timeout; `profile` with clone hints and warnings from the banner and AT@1.
- `packages/core/src/isotp.ts`: `parseFlowControl`, `decodeStMin`, `nextSendStep`, `IsoTpError`; the receiver rejects first frames that should have been single frames, restarts on a new first frame, and reports a stalled message.
- `packages/core/src/sim-net.ts`: the simulated adapter can print pending lines, answer only "pending", fail with a chosen adapter error, and change its banner and AT@1 answer.
- Tests: `packages/core/test/scan-robust.test.ts`.

Nothing here writes to a car. The write guard is untouched, and a write is never repeated by the adapter layer.
