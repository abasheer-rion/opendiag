# RD-12: Bluetooth Low Energy for the OBDLink CX

Written 2026-12-05. Research from public pages only, in our own words. **Nothing here has been run on a real adapter or a real car.** The code that follows from it (`packages/core/src/ble.ts`, `packages/cli/src/ble-noble.ts`) is tested with fakes only.

## Answer first

- The CX speaks BLE only (no classic Bluetooth). It exposes a serial-style service: one characteristic you subscribe to for replies, one you write commands to. The vendor publishes both.
- Writes must be cut to fit the connection's MTU, and only one write may be outstanding: wait for each acknowledgement. Replies arrive in pieces of any size and must be joined up.
- Everything above the pipe is the ordinary ELM327/STN text protocol, so the existing ELM327 code is reused unchanged.
- The advertising name, connection parameters and any rate limits are not published. They are unknown to us.

## Sources and confidence

| Tag | Source | Used for |
|---|---|---|
| S1 | OBDLink support article "OBDLink CX adapter notes" (vendor developer notes; the same text is mirrored on support.scantool.net and support.obdsol.com). Read 2026-12-05. | GATT layout, MTU, chunking, write flow control, pairing |
| S2 | Search summary of S1 plus a hobby forum post (Arduino forum, "ESP32 with ELM327") | Only to note that the FFF0/FFF1 pair is a common convention among cheap BLE ELM327 adapters. Not relied on. |

Confidence is per claim. "Vendor" means S1 states it directly. No source other than S1 was needed.

| # | Claim (own words) | Source | Confidence |
|---|---|---|---|
| 1 | The CX uses Bluetooth Low Energy 5.1 only. Classic Bluetooth is not supported. | S1 | high |
| 2 | The serial service is custom, short id FFF0. FFF1 sends notifications (adapter to host). FFF2 accepts writes, with or without response. | S1 | high |
| 3 | Standard device information service 180A gives manufacturer, model "OBDLink CX", the STN chip firmware version, and the Bluetooth modem firmware version. Service FEF5 is internal, ignore it. | S1 | high |
| 4 | Pairing is prompted by subscribing to FFF1 or writing FFF2 after service discovery. Bonding is only open for the first 5 minutes after power-up. Older hosts use a fixed PIN (vendor lists 123456). Link encryption is always on. | S1 | high |
| 5 | Maximum MTU is 247 bytes; the host decides what is negotiated. Android starts at 23 (20 usable bytes per write) unless it asks for more. iOS negotiates the highest value automatically. | S1 | high |
| 6 | A write longer than the MTU fails, so the host must split it. | S1 | high |
| 7 | Queued (prepared) writes are not supported. The host must wait for each write's acknowledgement before the next chunk. | S1 | high |
| 8 | Incoming data comes as notifications of varying size; the host should buffer and consume as a byte stream. | S1 | high |
| 9 | The text commands over this pipe are the usual ELM327/STN AT set, ending each command with a carriage return and each reply with the `>` prompt. | S1 implies (serial port), existing ELM327 behaviour in this repo | medium |
| 10 | Advertising name, connection interval, supervision timeout. | not in S1 | unknown |

## What we built from it

- A small `BleLink` interface (scan, connect, write, notify, disconnect). The BLE library sits behind it.
- Writes are cut to `MTU - 3` bytes (the 3 is the ATT header; the vendor's own example uses the full MTU as the chunk size, which we think is a slip, so we keep the margin). One write at a time, using write-with-response so the acknowledgement paces us (claim 7).
- If the link reports no MTU we assume 23, so 20 bytes per write. The cap is 247.
- Notifications are passed to the existing ELM327 layer, which already joins text up to the `>` prompt. Tests feed replies in fragments of 1, 7 and 20 bytes.
- A dropped link or a failed write becomes `LinkLostError`, and later requests fail at once instead of waiting for a timeout. "NO DATA" from the car stays a timeout, as with WiFi.
- Read-only rules are unchanged: the CLI wraps the transport in the same read-only guard as the other adapters.
- Real binding: `@stoprocent/noble` (MIT, maintained noble fork), an **optional** dependency of `packages/cli` only. Core has no native dependency.

## Not tested, not known

- **Real-device behaviour is untested.** No CX, no car and no Bluetooth radio were used. The noble binding was driven by a fake object shaped like noble's documented API, not by the real library talking to hardware.
- The exact noble calls (service and characteristic filtering, MTU read, disconnect events) follow its documentation and may need adjusting. On macOS noble reports an opaque UUID instead of a MAC address; use the name or that UUID with `ble:`.
- Whether the CX answers `STN`-style init (`ATZ`, `ATE0`, `ATL0`, `ATS0`, `ATH0`, `ATCAF1`, `ATSP0`) cleanly over BLE, and how long `ATZ` takes, is unverified.
- Throughput and the right timeouts over BLE are unmeasured. Defaults are the WiFi ones.
- Whether BLE is fast and reliable enough for UDS multi-frame reads is open.
- Unsolicited notifications that arrive after a timeout can be mistaken for the next reply. The ELM327 layer has this weakness for WiFi too; it is not fixed here.
- Background to keep in mind: RD-2 found no evidence that bootmod3 supports the CX. BLE here is for OpenDiag's own read-only use only.
