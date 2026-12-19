# Expert connections: every way to reach a car, and the connection screen it needs

Status: research and proposal. Docs only. Clean-room: written from public standards descriptions and general knowledge, in our own words. No BMW, ISTA, E-Sys or GPL text, data or code was copied. Where a number is from memory of a public standard and not checked on a car, it is marked (unverified).

**Precedence:** `docs/design/pro-expert-mode.md` wins on any conflict, including its critique rules 1 to 10 (one queue with jobs, clamped timing, typed hosts start read only, no scripts, no remote writes, loopback only). Reviewed 2026-12-18.

Owner brief: Pro should feel like ISTA in depth. Wire, IP, servers, timing, all reachable and editable. Owner car: 2017 F30 320i over ENET.

Companion docs: `docs/research/hardware-adapters.md`, `docs/research/protocols.md`, `docs/research/deep/bmw-enet-hsfz-wire-protocol.md`, `docs/design/pro-coder-architecture.md`.

## 0. Summary

- Eleven ways in, three layers: the physical link, the transport (framing and addressing), the diagnostic protocol (UDS or KWP) on top.
- Pro today: simulator and ENET over HSFZ only, with an address typed in. Core also holds DoIP, ELM327 over TCP, and BLE, but Pro's connect call accepts only `sim` and `enet`.
- Missing and worth building, in order: DoIP discovery and activation in the UI, serial ELM/STN over USB, timing editor, live link panel, a car-side agent for remote access, then SocketCAN and J2534.
- Rule that never bends: nothing listens on anything but 127.0.0.1, remote access only through an authenticated tunnel, and every connection starts read-only.

## 1. The stack in one picture

| Layer | Examples | What goes wrong here |
|---|---|---|
| Physical | OBD pins, Ethernet, Bluetooth, Wi-Fi, USB | no power, wrong pins, bad cable |
| Link or bus | K-line, CAN 500k, 100BASE-T1 over ENET | wrong bitrate, no activation line |
| Transport | ISO-TP, HSFZ, DoIP, ELM text | timing, flow control, addressing |
| Diagnostic | KWP2000, UDS | session timeout, security access |

The connection screen must show all four layers separately, so a failure can be pinned to one.

## 2. Each way in

Each entry: hardware, typical settings, failure signs, risks, Pro status.

### 2.1 K-line (ISO 9141-2 and ISO 14230 / KWP2000)

- Hardware: a K-line cable or an adapter with a K-line chip (ELM327 genuine chips speak it; many clones do not). OBD pin 7 is K, pin 15 is L (optional).
- Settings: 10.4 kbaud, 8N1. Start either with the 5-baud slow init (address sent at 5 baud, ECU answers with a sync byte and key bytes) or the fast init (about 25 ms low then 25 ms high, then a start-communication request). Timers: P1 inter-byte under 20 ms, P2 gap before a response about 25 to 50 ms, P3 between requests 55 ms to 5 s, P4 inter-byte from tester 5 to 20 ms (unverified, from the public standards).
- BMW note (unverified, from general knowledge): older E-series cars used a K-line variant on pin 7 for their own protocol (about 9600 baud, even parity, framed differently). The F30 does not use it for coding. Out of scope for the owner car.
- Failure signs: no sync byte, bus init error, garbage characters, works on one module only (shared line).
- Risks: low. Physical, no network exposure. A shorted K-line can lock several modules until power cycles.
- Pro status: none. Not planned until non-BMW or older-car packs need it.

### 2.2 D-CAN through a serial adapter (ELM327, STN, OBDLink, vLinker, clones)

- Hardware: adapter on OBD pins 6 (CAN-H) and 14 (CAN-L), car side 500 kbit/s. Host side is one of: USB serial, Bluetooth Classic serial (SPP), Bluetooth LE (OBDLink CX style service), Wi-Fi TCP.
- Settings:
  - Serial: 38400 baud is the ELM327 default for many; STN chips take 115200 or higher (`STBR`); some clone firmwares fix 9600 or 115200. Host side 8N1, no flow control.
  - Wi-Fi: the common default is 192.168.0.10, TCP 35000. Seen on many cheap units. Others differ, so the screen must let the owner type it.
  - Bluetooth: pairing PIN usually 1234 or 0000. BLE uses a vendor service with a notify and a write characteristic; MTU often 23 until negotiated, so writes chunk at 20 bytes.
  - ELM commands that matter for BMW: protocol 6 (ISO 15765-4, 11-bit, 500k) via `ATSP6`; set the request header with `ATSH6F1`; extended addressing so the first data byte is the target ECU (`ATCEA`); receive filter to the answering id (`ATCRA`); flow control control (`ATFCSH`, `ATFCSD`, `ATFCSM`); timeout in units of 4 ms (`ATST`); adaptive timing (`ATAT`). Treat the BMW id numbers as common public knowledge, not verified on our car.
  - Timing: P2 about 50 ms, P2* 5000 ms after a "response pending" frame, S3 session timeout 5 s so tester present about every 2 s.
- Failure signs: `?` on every command (clone limits), `BUFFER FULL` on long replies, `CAN ERROR`, `NO DATA` (wrong header or filter), `STOPPED`, hangs after 12 bytes of multi-frame (cheap clone buffer), slow first answers.
- Risks: Wi-Fi units are often an open access point on the default address with no login. Anyone near the car can talk to the bus. Bluetooth PINs are weak. A cheap adapter can drop mid-write.
- Pro status: core has the ELM327 transport, adapter profiling (flags probable clones from the version banner), a TCP text stream, and a BLE link (untested on hardware). Pro's connect call does not offer any of them yet. No USB serial in core.

### 2.3 ENET: Ethernet over the OBD port, HSFZ

- Hardware: an ENET cable (RJ45 to OBD). Pins (unverified here, check against a published pinout before drawing it): 3 and 11 carry receive, 12 and 13 carry transmit, 8 is the activation line, 16 is battery power, 4 and 5 are ground (the usual DoIP option on the OBD connector). The cable ties pin 8 to pin 16 through a resistor, commonly reported as about 510 ohm (unverified). Without activation the car's gateway stays silent on Ethernet.
- Settings: gateway answers on TCP 6801 for diagnostics. UDP 6811 is the control or discovery port. The tester picks a source address (0xF4 is the usual tester value). The target is a one-byte module address; the central gateway is commonly 0x10 (unverified for F30). The tester takes an address in the link-local range 169.254.x.x unless a DHCP server exists. Frame shape: 4 byte length, 2 byte control word (0x0001 diagnostic, 0x0002 acknowledge, 0x0011 identify, 0x0012 alive check), source byte, target byte, then a plain UDS message. See the wire-protocol research note for what is and is not confirmed.
- Timing: the diagnostic request is acknowledged first, then answered, so two timers exist: ack wait (short) and answer wait (P2 or P2* after a pending). Tester present about every 2 s.
- Failure signs: no link light (cable or activation); tester stuck at 169.254 with no reply (gateway asleep, ignition off); connection refused (another tester holds the single slot); ack but no answer (module asleep or wrong target); gateway error codes for wrong tester address, wrong control word, bad format, wrong destination, message too large, diagnostic application not ready; silent drop after minutes (keepalive missed).
- Risks: HSFZ has no login. Anyone on the same cable or bridged network can send requests. Laptops with Wi-Fi bridged to the Ethernet port would extend the car bus to the room. Never bridge.
- Pro status: supported. The ENET link in core has a state machine (finding, connecting, ready, degraded, lost), automatic reconnect with 250 ms to 4 s back-off, repeat of an interrupted read once, tester present every 2 s, and counters for requests, responses, timeouts, pending frames, acks, alive checks, gateway errors, drops, reconnects and retries, with last, min, max and total latency. Discovery sends one identify datagram on port 6811 per local interface; its byte layout is flagged unverified in the code. Pro accepts a typed local IPv4 address and an optional port.

### 2.4 DoIP (ISO 13400)

- Hardware: same ENET cable and activation line on cars that speak DoIP, or any Ethernet link to a DoIP gateway. Newer BMW generations and most other brands use it. Whether an F30 answers DoIP is not settled in public sources (open question).
- Ports and messages:
  - UDP 13400: vehicle identification request (payload types 0x0001 any, 0x0002 by EID, 0x0003 by VIN) and the response (0x0004) carrying VIN, 2-byte logical address, EID (6 bytes, often the MAC), GID, further-action byte. Vehicles also announce themselves three times, about 500 ms apart, after getting an address.
  - TCP 13400: routing activation request (0x0005) from the tester, response (0x0006). Response codes: 0x10 success, 0x11 success but confirmation required, 0x00 unknown source address, 0x01 no free socket, 0x02 source address mismatch, 0x03 already registered, 0x04 missing authentication, 0x05 rejected confirmation, 0x06 unsupported activation type (from the standard, unverified here).
  - Then diagnostic message (0x8001) with source and target logical address (2 bytes each), positive ack (0x8002) or negative ack (0x8003), alive check request and response (0x0007, 0x0008).
  - Header: protocol version 0x02, its inverse 0xFD, 2-byte type, 4-byte length.
  - External tester logical addresses sit in 0x0E00 to 0x0FFF; 0x0E80 is the common default and what core uses.
  - Optional TLS on TCP 3496 in the 2019 revision (unverified).
- Timing: initial inactivity about 2 s after the socket opens before routing activation must arrive; general inactivity about 5 minutes; control timeout 2 s (unverified, from the standard).
- Failure signs: no announcement (wrong link, activation line off), identification answered but activation code 0x02 or 0x04 (wrong tester address or an authentication need), activation 0x01 (another tester connected), negative ack codes for unknown target.
- Risks: the base standard has no authentication on the plain port. The vehicle broadcasts its VIN and MAC on the LAN. A DoIP gateway reachable from a shared network is a car on the network. Our rule applies: only the local link, never forwarded.
- Pro status: core has the DoIP framing, a DoIP transport with routing activation, and a fake DoIP server for tests. Not reachable from Pro's connect call. No UDP discovery for DoIP yet.

### 2.5 SAE J2534 pass-thru

- Hardware: a pass-thru device (many vendors) plus the vendor's driver. The host program calls a standard function set: open, connect (choose protocol), start message filter, read and write messages, IOCTL for settings, disconnect, close.
- Settings: protocols include CAN, ISO 15765 (CAN with ISO-TP done in the device), ISO 9141, ISO 14230, J1850. Timing parameters set through the config IOCTL include block size (BS, BS_TX), separation time (STMIN, STMIN_TX), wait-frame limit, and for K-line the P1 to P4 timers and idle time. A flow-control filter pairs a request id with an answer id.
- Platform: the standard driver is a Windows DLL found through a registry list of installed devices; typically 32-bit. macOS and Linux support is rare and vendor specific. Electron on the dev Mac would need a helper process on a Windows machine.
- Failure signs: device not listed (driver missing), connect error for an unsupported protocol, filter not set so no replies, buffer overflow, 32-bit and 64-bit mismatch.
- Risks: the DLL runs with the user's rights; trusting a vendor driver. If bridged over the network (section 2.9) it is a remote adapter.
- Pro status: none. Low priority for a Mac-first owner with ENET.

### 2.6 SocketCAN and raw CAN with ISO-TP

- Hardware: a USB CAN adapter. Common families: gs_usb or candleLight firmware boards (open hardware), PEAK PCAN-USB, Kvaser, and serial line CAN (slcan) boards. Wiring to OBD pins 6 and 14, 500 kbit/s, 120 ohm termination is already in the car so the adapter must not add its own (check the board's jumper).
- Linux: bring up with `ip link set can0 up type can bitrate 500000`. The kernel ISO-TP socket handles segmentation, block size and separation time in the kernel (in mainline since 5.10, unverified). Test tools exist (`candump`, `cansend`, `isotpsend`) but are GPL, so we use them to look, not to copy.
- macOS and Windows: no SocketCAN. Use the vendor library or talk to gs_usb directly over USB from user space; ISO-TP then lives in our code (core already has segmentation, flow-control parsing, separation time decode and a reassembler).
- Timing: ISO-TP separation time byte 0x00 to 0x7F is milliseconds, 0xF1 to 0xF9 is 100 to 900 microseconds; block size 0 means send all without waiting. Timeouts about 1 s for the next frame (N_Bs, N_Cr; core uses 1000 ms for N_Cr). BMW traffic uses an extended-addressing byte inside the data, which eats one payload byte per frame.
- Failure signs: bus-off, error passive counters climbing (wrong bitrate), no frames at all (not on pins 6/14, ignition off), flow control never answered (wrong ids), stuffing errors.
- Risks: raw CAN gives access to every module on the bus, including drive-train traffic when the gateway does not filter. Sending raw frames is write-level by nature. Receive-only (listen-only mode) must be the default.
- Pro status: none for adapters. Core ISO-TP code exists and is reusable.

### 2.7 Simulators and loopback

- What we have: a simulated car, fake ENET (HSFZ) and DoIP servers that listen on 127.0.0.1, and a fake ELM stream with quirks. The HSFZ server can inject faults: drop, stall, half-open, alive-check first, delay, and N pending answers; also a single-client mode.
- Others, for research and test beds: a virtual CAN interface on Linux (`vcan`), the python-can virtual bus, `socat` pseudo-terminals to pretend to be a serial adapter, public ELM327 emulators and ISO-TP or DoIP client libraries (check each licence before touching, several are GPL or unclear: unverified).
- Use: every connection kind needs a loopback twin so the screen can be exercised, demonstrated and timing-tested without a car. Mark loopback connections clearly (never look like the real car).
- Pro status: simulator selectable; fake servers used in tests, not offered in the UI.

### 2.8 Network adapter tunnelling (serial or CAN adapter over TCP)

- Idea: the adapter sits at the car; the app is elsewhere. A small relay turns the adapter into a TCP port.
- Tools: `ser2net` (serial to TCP), `socat` (any stream to any stream), `ssh -L` port forward, SocketCAN over a tunnel (cannelloni, or a custom bridge), vendor "remote pass-thru" services.
- Settings that matter: disable Nagle (`TCP_NODELAY`), short TCP keepalive, fixed baud on the serial side, bind the relay to 127.0.0.1 (see 2.9).
- Failure signs: bursts then stalls (Nagle or buffering), duplicate bytes after a reconnect, adapter reset on reconnect.
- Risks: this is the most common way to expose a car by accident. A relay bound to 0.0.0.0 is an open car for the whole network.
- Pro status: none.

### 2.9 Remote and relayed access

Model: a car-side agent (small program on a laptop or single-board computer at the car) plus the Pro app elsewhere, joined by an authenticated tunnel.

- Tunnel options: WireGuard, Tailscale (WireGuard with identity and access lists), SSH forwarding, Cloudflare tunnel with an access policy. The agent's own listener stays on 127.0.0.1; the tunnel carries traffic to it. Our hosting rule: public access only through authenticated tunnels, unguessable link or login, a cap on what it can do, and a log.
- Latency: each diagnostic round trip pays the network time. Multi-frame transfers with a block size above 0 pay it once per block. A 4 KB read at 80 ms round trip and block size 8 adds roughly half a second of waiting. Jitter hurts more than the average: P2 is about 50 ms in the car, so timers must be applied at the car end, not across the tunnel.
- What must live at the car end: tester present (S3 timer is 5 s and cannot depend on the WAN), ISO-TP flow control, response-pending handling, battery watch, and an immediate safe-state action if the tunnel drops. The app end sends whole requests and gets whole answers.
- Remote-coding risks: a drop in the middle of a write leaves a module half-written; no one at the car to see lights or hear the car; the car may be driven or locked; voltage sag; latency makes retries ambiguous; a stolen app login equals a physical presence. So: remote is read-only in v1 and the app end can never switch it. If remote writes are ever designed (owner question), the minimum would be a local confirmation at the car agent, a battery supply reading and a pre-write backup stored at the car end. Not planned.
- Failure signs: tunnel up but agent unreachable, handshake works but diagnostic times out (MTU, firewall), clock drift breaking tokens.
- Pro status: none. Design in section 5.

### 2.10 Replay (log file, no car)

- Idea: load a saved frame log and serve it to the screens as if it were a car, read only.
- Use: reproduce a fault, prove a decoder or checksum rule against a real capture, demo without hardware. Shown as REPLAY, never looks like a live car, no write mode exists.
- Pro status: core has the trace record format and anonymiser; no replay player. Doubles as the test harness for slices 4 to 7.

### 2.11 ICOM-type interface boxes (unverified)

- The workshop interface boxes sold with BMW's own tools are described publicly as Ethernet or USB devices that present the car as an IP address, so the HSFZ path should work unchanged. Their own management protocol is proprietary: we do not touch it, and nothing here depends on it.
- Pro status: none. Treated as "ENET with a typed address" until an owner capture says otherwise.

### 2.12 Wireless ENET bridges and USB-to-Ethernet dongles

- Two common bench setups. A USB-C or USB-A Ethernet dongle on the Mac is the normal way to reach the ENET cable; it should get a link-local address and show up as a row in the interface table. A Wi-Fi bridge that carries the ENET link to a laptop is possible but extends the car bus over radio with no login: warn, read only, and the screen says OPEN-AP when the bridge is unauthenticated.
- Never bridge the Mac's own Wi-Fi to the ENET port (internet sharing off). The interface table flags it if it sees a bridge.

### 2.13 DHCP, link-local and VLAN notes (unverified details)

- The car side does not hand out addresses on every setup; link-local 169.254 is the expected fallback. Show which method produced the tester address. A tester address in the wrong subnet is the commonest "no reply" cause. VLAN tagging on a managed switch between tester and car is possible in workshops; we do not tag, and a switch that does can look like a dead link.

## 3. Cross-cutting security rules

- Every listener binds 127.0.0.1. Core's fake servers already do. A "listen on all interfaces" switch must not exist.
- Never forward 6801, 6811, 13400, 35000 or a serial relay port to a LAN or WAN. Only through the authenticated tunnel, and only to the agent.
- Typed host must be a private or link-local address. Pro already rejects anything else (`isLocalIpv4` also accepts loopback today, which is wider than the simulator needs). Note this admits any device on a home LAN, not only a car: a typed host starts read only and must answer a gateway identify before any write mode is offered. Loopback only for the simulator or the owner's own agent profile. Public addresses refused outright.
- Discovery never walks a subnet. One datagram per local interface, or one typed host. Already the rule in core.
- The VIN in a discovery reply is not stored. Keep.
- Open Wi-Fi adapters and weak Bluetooth PINs get a visible warning on the row.
- Per-connection write permission, default off, never remembered across restarts.
- Everything logged: connection open, close, mode change, every non-read request.

## 4. What Pro supports now, at a glance

| Way in | Core code | Reachable from Pro |
|---|---|---|
| Simulator | yes | yes |
| ENET and HSFZ, typed address | yes, with reconnect and counters | yes |
| ENET discovery (UDP 6811) | yes, layout unverified | not exposed on a screen |
| DoIP | framing and transport | no |
| ELM327 over Wi-Fi TCP | yes | no |
| BLE adapter | yes, untested on hardware | no |
| USB serial adapter | no | no |
| K-line | no | no |
| J2534 | no | no |
| SocketCAN and raw CAN | ISO-TP pieces only | no |
| Remote agent | no | no |
| Replay of a saved log | trace record format only | no |
| ICOM-type box, wireless ENET bridge, USB-to-Ethernet dongle | same HSFZ path if they present an IP address (unverified) | typed address only |

## 5. The connection screen (proposal)

Tone: plain, dense, no marketing. Codes and numbers, not sentences. Dark, flat, rounded rectangles, icon tiles, per the existing style notes.

### 5.1 Layout

Three columns and a bottom bar.

1. Left: adapter list, ranked.
2. Middle: the selected connection's settings (the "profile").
3. Right: live link panel.
4. Bottom: raw console and frame log, collapsible.

### 5.2 Ranked adapter list

Rank by what gives the best result on the owner's car type, shown as a plain score line and the reason in codes:

1. ENET (HSFZ) with activation seen
2. ENET (DoIP) with activation seen
3. Serial STN or genuine ELM over USB
4. Wi-Fi ELM or STN
5. BLE adapter
6. SocketCAN or gs_usb (receive-only by default)
7. J2534 device
8. K-line cable
9. Remote agent
10. Replay of a saved log (REPLAY, read only)
11. Simulator and loopback (always last, always labelled SIM)

Only the simulator and ENET connect today; every other row shows greyed with its transport tag until built. ICOM-type boxes and wireless ENET bridges appear as ENET rows with a warning tag.

Each row: icon tile, name, link state dot, transport tag (HSFZ, DOIP, ELM, CAN, J2534, KLINE, REMOTE), address, and any warning tag (CLONE?, OPEN-AP, UNVERIFIED-LAYOUT). A "scan for adapters" action runs discovery and USB enumeration and adds rows; nothing auto-connects.

### 5.3 Manual entry

- Host and port fields, always available: host, port (defaults per transport, editable), tester address (hex), target gateway address (hex).
- Presets fill, never lock: ENET 169.254.x.x:6801, DoIP :13400, Wi-Fi ELM 192.168.0.10:35000.
- Validation shows the reason in one line: "not a local address", "port 1-65535", "hex 00-FF".
- Serial: device path, baud (9600, 38400, 115200, 230400, 500000, custom), data bits, parity, flow control.
- Saved profiles per car and per adapter, exportable as a small text file (no secrets inside).
- A non-default tester address, gateway address, custom port or custom host forces the connection read only until the identify and dry run pass (design rules 3 and 4).

### 5.4 Discovery

- Local interface table: name, address, netmask, link-local flag (core already lists these). Checkbox per interface for where discovery may send.
- Results table: host, source (HSFZ identify, DoIP announcement, DoIP identification), logical or diagnostic address, MAC or EID, time seen. VIN column hidden by default, shown only if the owner turns it on, never saved.
- A passive "listen for announcements" mode for DoIP (receive-only on the interface, no packets out).
- "Why nothing?" checklist generated from state: link up, address assigned, activation line, ignition, another tester connected.

### 5.5 Timing editor

Fields, each with default, range, and a reset:

- Tester present interval (default 2000 ms).
- P2 (default 50 ms) and P2* (default 5000 ms), S3 session timeout 5000 ms.
- Ack wait (HSFZ) and answer wait.
- ISO-TP: block size, separation time with unit (ms or microsecond codes), N_Bs, N_Cr, wait-frame limit.
- ELM: `ATST` and adaptive timing toggle, header, filter, extended address byte.
- Reconnect back-off list (default 250, 500, 1000, 2000, 4000 ms) and retry count.
- Max response-pending count and total request deadline (core defaults 100 and 30 s).
- K-line P1 to P4 when that transport exists.
- A "dry run" button: sends a harmless read, shows the measured numbers beside each field so the owner sets values from evidence.
- Values outside the standard range show in amber with the standard's range. Control is the point, so amber is allowed on a read-only connection, but there is a hard clamp (tester present at most half of S3; S3, P2, P2* and deadlines inside a fixed outer range) and the editor is locked while a job runs. A connection with non-default timing cannot be switched to write. Retry counts here apply to look requests only; a changing frame is never sent twice whatever is typed. Changes apply to the current connection only unless saved to a profile.

### 5.6 Live link diagnostics

Updating about twice a second, as numbers:

- State (idle, finding, connecting, ready, degraded, lost) and time in state.
- Frame counters: requests, responses, acks, pending, alive checks, tx and rx bytes.
- Errors: timeouts, gateway error codes (with the code number and name), drops, reconnects, retries.
- Latency: last, min, mean, max, and a small histogram. A 60-second strip chart.
- Per-layer line: LINK (carrier, activation), TRANSPORT (tester address accepted, slot held), DIAG (session type, last tester present).
- Voltage if the adapter reports it (ELM `ATRV`).
- Raw frame log: direction, time offset, hex, decoded header, expandable to the UDS decode. Filter by module. Save to file. Copy a frame as hex.
- A "link verdict" line in codes, for example `LINK OK / TRANSPORT OK / DIAG NO-ANSWER 0x10`.

### 5.7 Per-connection read-only default

- Every new connection opens in read-only mode. The mode is per connection, not global, and resets on each open and on each reconnect.
- Read-only already exists in core as a wrapper that lets only read services through (OBD read modes, UDS 0x19, 0x22, 0x3E, default session). Show the allowed service list on screen.
- Switching on writes needs: the existing real-car confirmation, F-series confirmation, a fresh battery reading, and a typed phrase. A visible red banner and a counter of write requests sent for as long as it is on. Closing the connection or any link drop returns it to read-only.
- Remote connections cannot be switched to write from the app end at all. See 2.9.
- The console never sends a changing frame, in any mode (see 5.8). The write switch does not unlock it.

### 5.8 Console

- A command line for the selected transport. HSFZ and DoIP: a hex frame composer (target, service, data) with decode on the answer, look services only. ELM: adapter info commands only (version, voltage, protocol), never header, filter or init changes on a live connection. CAN: receive-only view in v1, no raw frame box.
- History and repeat of look requests. No saved scripts, no scripting in v1. Off while a job holds the car lock.

## 6. Build order (partly superseded by the slice table in the design page)

1. Expose discovery and the link counters in the Pro connect screen (core exists).
2. Timing editor wired to the existing link options, with the dry run.
3. DoIP: UDP discovery, identification, routing activation, selectable beside HSFZ.
4. Serial ELM and STN over USB (adds a serial dependency; keep it behind an interface like BLE).
5. Frame log and console.
6. Car-side agent plus tunnel profile; remote read-only.
7. SocketCAN and gs_usb receive-only, then write.
8. J2534 helper, K-line only if a pack needs it.

## 7. Open questions

- Do we want REPLAY before any new transport? (Recommended: yes, it is the test harness.)

- Does the F30 gateway answer DoIP, HSFZ, or both, and on which addresses? Needs a capture on the owner car.
- HSFZ discovery request and reply bytes remain unconfirmed in public sources.
- Whether the ENET cable's activation resistor value matters on this car.
- Remote writes: do we ever allow them? Current answer: no.
- Which USB serial library fits the Electron build without a native build step.

## 8. Sources (public; read for ideas only)

Licences noted where a project is cited. Do not copy code or text from any of them.

- ISO 13400-2 and -4 (DoIP, network and OBD-connector parts), ISO 14229-1 (UDS), ISO 15765-2 (ISO-TP), ISO 14230 (KWP2000), ISO 9141-2, SAE J2534-1. Paid standards; only public summaries used.
- ELM Electronics ELM327 datasheet, public PDF: https://www.elmelectronics.com/ds/elm327ds.pdf (vendor datasheet, no reuse licence).
- STMicroelectronics-compatible STN command set, OBD Solutions public reference: https://www.obdsol.com (vendor docs).
- Linux kernel SocketCAN documentation: https://docs.kernel.org/networking/can.html (GPL-2.0 kernel docs; read only).
- can-utils: https://github.com/linux-can/can-utils (GPL; reference only).
- python-can: https://github.com/hardbyte/python-can (LGPL; reference only).
- candleLight and gs_usb firmware: https://github.com/candle-usb/candleLight_fw (check licence; reference only).
- Wireshark DoIP and HSFZ dissector field references: https://www.wireshark.org (GPL; field names only).
- Scapy DoIP and HSFZ layer docs: https://scapy.readthedocs.io (GPL-2.0; reference only).
- ser2net: https://github.com/cminyard/ser2net (GPL; reference only).
- socat: http://www.dest-unreach.org/socat/ (GPL; reference only).
- WireGuard: https://www.wireguard.com ; Tailscale docs: https://tailscale.com/kb (vendor docs).
- Cloudflare Tunnel and Access docs: https://developers.cloudflare.com/cloudflare-one/ (vendor docs).
- EdiabasLib public README for HSFZ and DoIP port names: https://github.com/uholeschak/ediabaslib (licence: check before any reuse; used here for port numbers only).
- Our own notes: `docs/research/deep/bmw-enet-hsfz-wire-protocol.md`, `docs/research/hardware-adapters.md`, `docs/research/protocols.md`.
