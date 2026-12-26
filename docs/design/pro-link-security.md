# Pro link security: threat model

Owner ask (2026-12-26): a secure connection between the car and the software, no interlopers, no chances of hacks.

## What can and cannot be done

The car's own diagnostic protocols (UDS over ENET/HSFZ or DoIP, OBD-II over CAN) have no encryption and no login on the wire. We cannot add either on the car side and we cannot make the car check who we are. Anyone who can put frames on the cable, on the CAN bus, or on the network the adapter sits on can talk to the car as well as we can.

What we can do, and do here:

1. Make the software side hard to trick: only local adapter addresses, only the network the adapter is on, no listening sockets, a locked-down window.
2. Notice when the adapter or the car is not the one we saw before, or when an answer cannot be from the module we asked.
3. When something looks wrong: turn writing off for the connection, close the link where the answer cannot be trusted, and say so in red.
4. Tell the owner plainly which kind of link is the least exposed (the adapter's own cable) and which is not (Wi-Fi, shared networks).

Nothing here makes a link "secure" in the sense of encrypted or authenticated. The panel says what was checked, never that the car is protected.

## Assets

| Asset | Why it matters |
|---|---|
| The car's control units | A wrong frame can change or stop a module. Written to only through the armed link. |
| Saved copies, history, backup files | Needed to put a module back. A tampered copy would put back wrong data. |
| The owner's Mac | The app runs as the owner. A hole in the window is a hole in the Mac. |
| The car number (VIN) and adapter id | Privacy, and the key for "is this the same car". Kept only as hashes in the pin file. |
| The download and update path | A tampered app would hold every other asset. |

## Trust boundaries

| Boundary | Trust | Notes |
|---|---|---|
| Car gateway and modules | Trusted to be the car, not authenticated | Cannot be proven by us |
| The cable (ENET) between Mac and car | Physical access needed to attack it | Least exposed link |
| Wi-Fi or Bluetooth dongle | Weak: radio range, shared network, evil twin | Pro uses ENET and the simulator only. Bluetooth is not used. Wi-Fi style adapters appear as a private address and get a yellow warning |
| The Mac's network stack and other apps | Not trusted to stay quiet | We bind to one network and listen for nothing |
| The Pro window (Electron) | Ours, but runs a web page | Isolated, no network, no remote content |
| Main process and IPC | Trusted code, untrusted callers | Every call checked for sender frame and shape |
| Local files (vault, history, pins, backup files) | Same user can change them | Hash-chained log, mode 600, symlinks refused |
| Web app (packages/app) | Runs in a browser | Has no WebSerial, WebUSB, Web Bluetooth or WebSocket code. A gate exists for any that is added |
| Release channel | Download page and checksum | See below |

## Attackers and what each control does and does not stop

| Attacker | Control | Stops | Does not stop |
|---|---|---|---|
| Rogue Wi-Fi adapter or evil twin | Address policy, identity pin, yellow warning | An adapter on a public address; a different adapter on an address we know; an adapter that names a different car than the car does | A first-time rogue adapter on a private address that relays to a real car. Use the cable |
| A second device answering on the same network | Reply checks (source, duplicate, conflict, impossible value) | A reply from a module we did not ask; two different answers to one question (link closed); frames that claim to come from this Mac | A device that races and wins with one plausible, correct-looking answer |
| ARP spoofing on a shared network | Same as above, bind to one network | Answers from a module not asked; swapped car or adapter seen later | A man in the middle that forwards every frame unchanged (and could add its own). No protocol protection exists |
| Malicious website talking to a local port | No listening sockets; preview helper binds 127.0.0.1 and checks Host and Origin | The app opens no port for a page to reach. The preview helper (dev only) refuses other origins | A page attacking some other app's port |
| Malicious local app on the Mac | Loopback refused in the shipped app; sender checks; no listeners | A local fake adapter on 127.0.0.1; a local app calling the app's IPC | An app running as the owner with full file access (it can edit anything the owner can) |
| Tampered download | Checksum on the download page, ad-hoc signed app, asar integrity fuse, manual update check with a signed manifest | A changed archive that no longer matches its hash; a manifest that is not signed | An owner who skips the checksum |
| Poisoned dependency | Lockfile with sha512 for every package, pinned workflow actions, pinned pnpm 10 (which does not run dependency install scripts), the four native add-ons switched off by name, no install scripts of our own, no git or tarball sources, audit policy | A swapped package at the same version; a moving action tag | A malicious release of a package we choose to update to. Review upgrades |
| A malicious module on the bus | Reply checks; writes only through the armed link with the ceiling | A module that answers for another; impossible values | A real module that lies in a plausible way. Not detectable from the diagnostic side |
| Page content in the Pro window | CSP, no remote content, navigation and windows blocked, webview off, permissions denied, sandbox, context isolation | Script from outside; a page that opens a new window or navigates away | A bug in Electron itself. Keep Electron updated |
| IPC from a foreign frame | Sender frame check (top frame, our own scheme and host), channel list, argument shapes | Calls from a sub-frame or another page | None known |
| Path tricks through IPC or the page address | The window never names a path (system dialog only); symlinks and dot-dot refused; the page address resolves inside the app folder only | Reading or writing outside the chosen file | A symlink swapped between check and use by a process with write access to that folder |

## Controls and where they live

| Control | Requirement | Code | Tests |
|---|---|---|---|
| Address policy: link-local, private only; no names; adapter ports only; no loopback in the shipped app; checked on every connect; connect to the checked number | SR-120 | `packages/core/src/link-trust.ts`, `link.ts`, `packages/desktop/src/pro/session.ts`, `main.ts` | `link-trust.test.ts`, `link-anomaly.test.ts`, `pro-link-security.test.ts` |
| Bind to the one network the adapter is on | SR-120 | `pickInterface`, `tcp.ts`, `session.ts` | same |
| Identity pin (hashed), mismatch and change refused, re-check before each write job | SR-121 | `PinBook`, `parseVehicleAnnouncement`, `parseIdentText`, `identifyAdapter`, `session.ts` | `link-trust.test.ts`, `pro-link-security.test.ts` |
| Reply checks, drop to read-only, abort on conflicting answers | SR-122 | `link.ts` (`flag`, `receive`, `waitFor`), `session.ts` (`raise`) | `link-anomaly.test.ts`, `pro-link-security.test.ts` |
| No listeners, no inbound; web link gate | SR-123 | scan test, `webLinkRefusal` | `link-security-scan.test.ts` |
| Window and IPC hardening | SR-124 | `security.ts`, both `main.ts`, `preload.cts`, `history-disk.ts` | `pro-electron-hardening.test.ts`, `security.test.ts` |
| Security panel | SR-125 | `securityStatus`, `screens.tsx` | `link-trust.test.ts`, `pro-link-security.test.ts` |
| Supply chain | SR-126 | `docs/ops/supply-chain.md` | `link-security-scan.test.ts` |

## Residual risk

- The wire is open. A device between the Mac and the car (or on the car's bus) can read everything and send anything the car accepts. The write guards (read-only link, armed link for one job, hard ceiling, saved copy first, battery and ignition checks) still apply to us, not to that device.
- The first connection on an address cannot be told from a rogue adapter that relays honestly. The pin only helps from the second time.
- Identify answers and DoIP announcement layouts come from public sources and have not been checked on a real car. A real adapter that does not announce itself is shown as yellow: only the car's own number is checked.
- Timing: no rule that a reply is "too fast" was added. No car timings have been measured. The existing silence and late-reply handling is unchanged.
- The "unexpected source" and "unsolicited acknowledgement" rules may fire on a real gateway that sends frames we do not expect. They fail toward read-only. If that happens on a real car, widen them on evidence, not on a guess.
- The listener count is read from the runtime. It counts listening TCP sockets only. It shows a number the runtime reports, not a proof about every library.
- UDP sockets are open for a moment while the app looks for adapters or asks one who it is. The one-adapter question is bound to the network the adapter is on. The broadcast search still has one socket open on all networks for about a second; anything it hears is dropped unless the address is local and parses as an adapter answer. A source address on a local network can be faked.
- A reply from an address that timed out is believed as a late answer for 18 seconds (a guess, not measured), then treated as a stranger. A device that answers as an empty address inside that window is not noticed. It is never given to a request either way.
- A replayed or raced answer that matches the question is not detectable on this wire. The second, different answer is, if it arrives within the duplicate window (3 seconds) or while the question is open.
- The older Mac app window (not Pro) still allows loopback addresses and any port, with the address checked at the window's edge only. It is read-only and has no pins or reply checks. Pro is the app these checks were built for.
- An IPv6 link-local address is accepted without tying the connection to a network. Pro asks for number addresses such as 169.254.x.x; nothing in the app offers IPv6.
- A car number that is one repeated character (all zeros) is refused. Any other well-formed number is trusted on first sight, then pinned.
- Pinning and the pin file are same-user data. A process running as the owner can delete the pin file and the next connection is a first connection.
- The pnpm pin and the ignored native add-ons keep install scripts off for people who build with pnpm 10 or later. Anyone who installs with another tool or an older pnpm gets none of that. Four packages in the lockfile closure (the Bluetooth and serial add-ons under the command line tool) carry install scripts and are held back by that setting.

## Owner guidance (plain)

- Use the adapter's own cable, plugged straight into the Mac. The address starts with 169.254.
- Never connect to a car over public or shared Wi-Fi, or through a hotel or office network.
- Do not leave an adapter on an open Wi-Fi network. If it has a Wi-Fi mode, turn it off or give it a password.
- If the app says the adapter or the car is not the one it saw before, stop. If you changed them on purpose, say so and connect again. If you did not, unplug and check what is on the cable.
- If the panel is red, writing is off for that connection. Reading still works. Connect again to start clean.
- Download only from the page that shows the checksum, and compare it before opening the file. Check for updates by hand.

## Release channel

Downloads come from the documented download page with a SHA-256 checksum beside each file (`docs/design/pro-packaging-and-updates.md`). The update check is manual, runs only on a click, and reads a manifest that must verify against the public key in the app (`update-key.ts`). No timer starts it. A manifest that does not verify is ignored.

## Not done, on purpose

- No encryption or authentication toward the car. It cannot be added from our side.
- No tunnelling, VPN or pairing scheme for adapters we do not control.
- No new dependencies were added for any of this.
