# Hazard log

Generated from `hazards.json` by `render.mjs`. Edit the JSON, not this file. A test fails if they differ.

A lightweight FMEA/STPA style log for OpenDiag Pro. **No real car has run any of this.** Status words mean what they say: `mitigated-tested` is proven only on the simulator and by unit tests, `mitigated-unproven` also needs a real car or real adapter, `open` blocks release stages that depend on it.

## Scale

- **S1**: catastrophic: car unusable or a safety function lost
- **S2**: major: module needs a proper tool, or the owner is misled about the car's state
- **S3**: minor: wear, legal, or log quality

## Summary

- 86 hazards: 38 S1, 42 S2, 6 S3.
- mitigated-tested: 30
- mitigated-unproven: 47
- open: 7
- accepted: 2

## Status values

- `mitigated-tested`: every control has at least one automated test
- `mitigated-unproven`: controls exist and are tested in the simulator, but the hazard needs a real car or hardware to prove them
- `open`: a control is missing or untested; blocks any release stage that depends on it
- `accepted`: residual risk accepted by the owner, written down

## Index

| Id | Sev | Status | Hazard | Controls |
|---|---|---|---|---|
| H-001 | S1 | mitigated-unproven | Write cut off half way | SR-020, SR-021, SR-022, SR-023, SR-024, SR-025, SR-065 |
| H-002 | S1 | mitigated-tested | Write lands on the wrong module | SR-001, SR-003, SR-010 |
| H-003 | S1 | mitigated-tested | Write on the wrong car | SR-011, SR-012, SR-013 |
| H-004 | S1 | mitigated-unproven | Wrong bytes or bad checksum written | SR-002, SR-004, SR-005, SR-006, SR-086 |
| H-005 | S2 | mitigated-unproven | Other bus traffic disturbs a write | SR-007, SR-014, SR-015, SR-040 |
| H-006 | S1 | mitigated-unproven | Battery voltage falls during a write | SR-030, SR-031, SR-032 |
| H-007 | S2 | mitigated-tested | Same write sent twice | SR-008, SR-016, SR-023 |
| H-008 | S1 | mitigated-tested | Write after permission has ended (stale arm) | SR-009, SR-017, SR-018, SR-019 |
| H-009 | S1 | mitigated-unproven | Two testers on one car | SR-015, SR-040, SR-041, SR-042, SR-043 |
| H-010 | S1 | mitigated-tested | Flashing or programming request | SR-001, SR-003 |
| H-011 | S1 | mitigated-tested | Security access abuse locks the module out | SR-044, SR-045 |
| H-012 | S1 | mitigated-tested | Airbag change | SR-010, SR-046, SR-047 |
| H-013 | S1 | mitigated-tested | Brakes, ABS or steering change | SR-010, SR-046 |
| H-014 | S1 | mitigated-tested | Immobiliser or key change | SR-010, SR-046, SR-048 |
| H-015 | S2 | mitigated-tested | Fault clear hides an unfixed fault | SR-049, SR-050, SR-051, SR-052 |
| H-016 | S2 | mitigated-tested | Emissions codes hidden | SR-047, SR-049, SR-053 |
| H-017 | S2 | mitigated-unproven | Adapter lies or is a clone | SR-005, SR-016, SR-054 |
| H-018 | S2 | mitigated-tested | Slow or out-of-step reply taken as the answer | SR-016, SR-017, SR-055 |
| H-019 | S1 | mitigated-tested | Restore writes the wrong value | SR-056, SR-057, SR-058, SR-059 |
| H-020 | S2 | mitigated-tested | Vault file corrupted or tampered | SR-056, SR-060, SR-061, SR-062 |
| H-021 | S1 | mitigated-tested | Wrong backup restored | SR-057, SR-058 |
| H-022 | S2 | open | App update changes safety behaviour | SR-070, SR-071, SR-072, SR-073 |
| H-023 | S1 | open | A bug in the guards themselves | SR-001, SR-009, SR-066, SR-067, SR-068, SR-069 |
| H-024 | S2 | mitigated-tested | The screen tells the owner something untrue | SR-063, SR-064, SR-065 |
| H-025 | S1 | mitigated-tested | Helper reachable from the network or another website | SR-080, SR-081 |
| H-026 | S1 | mitigated-tested | Compromised window sends commands outside the list | SR-068, SR-082, SR-083, SR-084 |
| H-027 | S2 | mitigated-tested | Real car mode left on or carried over | SR-012, SR-013, SR-014 |
| H-028 | S1 | mitigated-tested | Simulator-only feature reaches a real car | SR-011, SR-012, SR-045, SR-085 |
| H-029 | S1 | open | Coding layout guess is wrong | SR-086, SR-087 |
| H-030 | S2 | mitigated-unproven | Module left in a non-default session | SR-088, SR-089 |
| H-031 | S1 | mitigated-unproven | Write while the engine runs or the car moves | SR-033, SR-034 |
| H-032 | S1 | mitigated-unproven | App or laptop dies mid-job | SR-022, SR-023, SR-024, SR-025, SR-090 |
| H-033 | S2 | mitigated-tested | Stop pressed at a bad moment | SR-018, SR-021, SR-052, SR-091, SR-092 |
| H-034 | S1 | mitigated-tested | Clear sent to a safety module | SR-046, SR-049, SR-050 |
| H-035 | S3 | mitigated-tested | Secrets leak into logs | SR-093 |
| H-036 | S1 | mitigated-tested | A data pack asks for something dangerous | SR-010, SR-047, SR-048, SR-094 |
| H-037 | S2 | mitigated-tested | Lock file damaged or clock jumps | SR-040, SR-042, SR-043 |
| H-038 | S2 | open | Build or dependency tampering | SR-074, SR-084 |
| H-039 | S2 | open | Owner skips the physical checklist | SR-095, SR-096 |
| H-040 | S2 | open | A safety test is flaky or skipped and hides a regression | SR-072, SR-075 |
| H-041 | S2 | mitigated-tested | Disk full or read only stops the backup | SR-020, SR-060, SR-062 |
| H-042 | S3 | accepted | Repeated writes wear the module | SR-008, SR-097 |
| H-043 | S3 | accepted | Legal rules on lighting or emissions are broken | SR-047, SR-096 |
| H-044 | S2 | open | Two safety branches merge into something unsafe | SR-070, SR-071, SR-076 |
| H-045 | S1 | mitigated-tested | The public website's car path writes to a real car | SR-098, SR-100 |
| H-046 | S1 | mitigated-tested | Safety checks are bypassed or hollowed out | SR-099, SR-100, SR-101, SR-102, SR-106, SR-104, SR-105 |
| H-047 | S1 | mitigated-tested | A guard is reached through a path nobody listed | SR-103, SR-100 |
| H-048 | S2 | mitigated-unproven | Safety state is stale or out of order | SR-017, SR-042 |
| H-049 | S2 | mitigated-unproven | An update check disturbs a car job, leaks owner data, or is fooled by a forged release file | SR-107, SR-108, SR-109 |
| H-050 | S2 | mitigated-unproven | The exported backup file leaks something or opens without the passphrase | SR-110, SR-116 |
| H-051 | S2 | mitigated-unproven | A damaged or altered backup file is trusted or partly restored | SR-111, SR-112 |
| H-052 | S1 | mitigated-unproven | A restore puts the wrong car's copies in place, overwrites a saved copy, or writes to a car | SR-112, SR-118 |
| H-053 | S2 | mitigated-unproven | A changed or missing history record is trusted | SR-113, SR-119 |
| H-054 | S1 | mitigated-unproven | The mileage is written, edited, hidden or filled in | SR-114, SR-119 |
| H-055 | S3 | mitigated-unproven | History is deleted or lost without the owner knowing | SR-115 |
| H-056 | S2 | mitigated-unproven | The backup taken when a car connects writes to the car, hides a failure, or delays the owner | SR-117 |
| H-057 | S1 | mitigated-unproven | A rogue or spoofed device answers in place of a module | SR-122, SR-121 |
| H-058 | S1 | mitigated-unproven | The adapter or the car is not the one the owner thinks it is | SR-121, SR-122 |
| H-059 | S1 | mitigated-unproven | The app connects to an address that is not a local adapter | SR-120 |
| H-060 | S2 | mitigated-unproven | A page or a program reaches the app through a port it listens on | SR-123 |
| H-061 | S1 | mitigated-unproven | A call into the app comes from the wrong place | SR-124 |
| H-062 | S2 | mitigated-unproven | A file path leads somewhere it should not | SR-124 |
| H-063 | S1 | mitigated-unproven | A tampered download or a poisoned dependency | SR-126 |
| H-064 | S2 | mitigated-unproven | The owner connects over a link that is open to others | SR-120, SR-125 |
| H-065 | S1 | mitigated-unproven | A logging profile smuggles in a write, a session, a routine or any other request that is not a plain read | SR-127 |
| H-066 | S2 | mitigated-unproven | Logging floods the car's bus, starves the keep-alive, or runs while a job or an armed write holds the car | SR-128, SR-133 |
| H-067 | S2 | mitigated-unproven | A recording is silently cut short, lost or rewritten | SR-129, SR-133 |
| H-068 | S2 | mitigated-unproven | A wrong unit or scale is shown for a reading | SR-130 |
| H-069 | S3 | mitigated-unproven | Readings out of time order make a chart or a test lie | SR-129 |
| H-070 | S2 | mitigated-unproven | A replay is mistaken for a live car | SR-131 |
| H-071 | S2 | mitigated-unproven | A threshold test claims a diagnosis or hides a broken reading | SR-132 |
| H-072 | S1 | mitigated-unproven | A write is sent again by a retry rule, without checking the module | SR-135, SR-134 |
| H-073 | S2 | mitigated-unproven | A retry storm floods the link, or an error loop never ends | SR-135, SR-136, SR-137 |
| H-074 | S2 | mitigated-unproven | An endless 'response pending' keeps the app waiting for ever or sends the request again | SR-136 |
| H-075 | S2 | mitigated-unproven | An error is swallowed, so the owner is told nothing or something untrue | SR-134, SR-138 |
| H-076 | S1 | mitigated-unproven | A dangerous refusal is classed as harmless and asked again | SR-134, SR-135 |
| H-077 | S1 | mitigated-unproven | A clean-up or post-flight step is skipped when something fails | SR-138 |
| H-078 | S2 | mitigated-unproven | A request reaches the car outside the protocol runner | SR-138 |
| H-079 | S2 | mitigated-unproven | The circuit breaker does not trip, so a failing job keeps going | SR-137 |
| H-100 | S2 | mitigated-unproven | The Rust framing reads the wire differently from the TypeScript | SR-200 |
| H-101 | S2 | mitigated-unproven | The Rust reading of a saved backup or history differs from the TypeScript one | SR-201 |
| H-080 | S1 | mitigated-unproven | The second (Rust) implementation changes what reaches the car, or disagrees and nobody notices | SR-139, SR-140 |
| H-200 | S2 | mitigated-unproven | The Rust copy of the link gate or lock answers differently from the TypeScript and is later trusted | SR-300, SR-301 |
| H-210 | S2 | mitigated-unproven | The Rust copy of the job engine or assisted job answers differently from the TypeScript and is later trusted | SR-310, SR-311 |
| H-220 | S2 | mitigated-unproven | The Rust copy of the backup vault or checksum answers differently from the TypeScript and is later trusted | SR-320, SR-321 |
| H-230 | S3 | mitigated-tested | A fault code with no description is shown with an area it does not belong to | SR-330 |

## Entries

### H-001 Write cut off half way

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: A coding block write is interrupted, so the module holds a half-written block and may not start or may misbehave.
- Cause paths: adapter or cable drops mid-write; laptop sleeps or app is killed mid-write; module resets itself mid-write; owner unplugs.
- Controls: SR-020, SR-021, SR-022, SR-023, SR-024, SR-025, SR-065 (see REQUIREMENTS.md).
- Residual risk: Cannot be removed: if the module itself stops answering for a reason outside the block, no software put-back helps. Reduced to the saved-copy put-back plus the physical checklist.
- Open gap: No real-car evidence. The put-back path is proven only against the simulator and fault injection.

### H-002 Write lands on the wrong module

- Severity: S1. Status: mitigated-tested.
- What goes wrong: A frame meant for one module reaches another (wrong address, stale target, grant for module A used on B).
- Cause paths: wrong target address in a job; grant reused across modules; bug in address handling.
- Controls: SR-001, SR-003, SR-010 (see REQUIREMENTS.md).
- Residual risk: Low. The grant names exactly one module and the ceiling checks the target on every frame.

### H-003 Write on the wrong car

- Severity: S1. Status: mitigated-tested.
- What goes wrong: The saved copy or plan belongs to another car, and the write goes to a car it was not made for.
- Cause paths: owner connects a different car mid-session; plan reviewed on car A then adapter moved to car B; engine computer and body module give different car numbers.
- Controls: SR-011, SR-012, SR-013 (see REQUIREMENTS.md).
- Residual risk: Low for the app. A car swapped between two cars with identical numbers is not detectable.

### H-004 Wrong bytes or bad checksum written

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: The block written has the wrong length, wrong bits changed, or an invalid checksum.
- Cause paths: bug in the value-to-bytes step; pack entry with wrong layout; checksum rule wrong for the module.
- Controls: SR-002, SR-004, SR-005, SR-006, SR-086 (see REQUIREMENTS.md).
- Residual risk: The app proves length, allowed bits and checksum arithmetic. It cannot prove a byte means what the entry says it means. Only a real car and a trusted second tool settle that.
- Open gap: Layout of the first entry (block 0x5a10) is a made-up guess. Stage 1b (compare with a proper tool) is manual.

### H-005 Other bus traffic disturbs a write

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: Extra requests, door events or another tool add traffic while a write is in flight, so the module answers late or wrongly.
- Cause paths: a read sent during a write; another tester on the socket; wake-up events from doors or lights.
- Controls: SR-007, SR-014, SR-015, SR-040 (see REQUIREMENTS.md).
- Residual risk: Medium. Another tool on the socket cannot be seen by the app. Covered by the physical checklist only.
- Open gap: Cannot detect a second tool on the OBD socket.

### H-006 Battery voltage falls during a write

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: A falling battery during a write is the most common way to leave a module half-written.
- Cause paths: no charger connected; charger drops out; ignition on with many loads; voltage cannot be read.
- Controls: SR-030, SR-031, SR-032 (see REQUIREMENTS.md).
- Residual risk: The 12.5 V floor is a guess. A reading can be wrong or stale. The physical charger rule is the real control.
- Open gap: Voltage floor and sag threshold are guesses (pro-first-car-protocol.md). Not checked against a real car.

### H-007 Same write sent twice

- Severity: S2. Status: mitigated-tested.
- What goes wrong: A write is repeated without a read-back, so counters wear, or a second write overwrites a state we did not see.
- Cause paths: retry after a lost reply; double click on Start or Restore; queue replays a frame.
- Controls: SR-008, SR-016, SR-023 (see REQUIREMENTS.md).
- Residual risk: Low. A second write is refused until the block is read back.

### H-008 Write after permission has ended (stale arm)

- Severity: S1. Status: mitigated-tested.
- What goes wrong: A link built for writing is kept and used after the job ended, the time ran out, or Stop was pressed.
- Cause paths: queued write sent after Stop; timer runs out during the settle gap; job object kept and reused; permission widened after arming.
- Controls: SR-009, SR-017, SR-018, SR-019 (see REQUIREMENTS.md).
- Residual risk: Low. Arming builds a separate object that dies with the job.

### H-009 Two testers on one car

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: A second window of the app, or another tool, talks to the same car while a job is running.
- Cause paths: two OpenDiag windows; another laptop or phone dongle; reads sent during a job.
- Controls: SR-015, SR-040, SR-041, SR-042, SR-043 (see REQUIREMENTS.md).
- Residual risk: Other tools cannot be seen. Two app windows are covered by the car lock.
- Open gap: Third-party tool on the same socket is only a checklist item.

### H-010 Flashing or programming request

- Severity: S1. Status: mitigated-tested.
- What goes wrong: A request to reprogram a module (programming session, download, transfer) is sent.
- Cause paths: a job, pack or console frame asks for it; bug builds service 0x34 to 0x38 or session 0x02.
- Controls: SR-001, SR-003 (see REQUIREMENTS.md).
- Residual risk: None known: the code path does not exist and the ceiling refuses every unlisted service.

### H-011 Security access abuse locks the module out

- Severity: S1. Status: mitigated-tested.
- What goes wrong: Wrong keys are sent until the module refuses all further access.
- Cause paths: key guessing code; retry loop on a refused unlock; simulator key used on a real adapter.
- Controls: SR-044, SR-045 (see REQUIREMENTS.md).
- Residual risk: None known for the app: no key exists for a real car and no 0x27 key frame can be armed over a real adapter.

### H-012 Airbag change

- Severity: S1. Status: mitigated-tested.
- What goes wrong: A write or clear changes airbag (SRS) behaviour or hides its fault, so a safety function is lost without warning.
- Cause paths: pack or job names the airbag module; clear of all modules includes airbag; coding entry maps to airbag block.
- Controls: SR-010, SR-046, SR-047 (see REQUIREMENTS.md).
- Residual risk: Low. Safety modules are read only for every use. Note: a parallel branch (pro-srs) adds airbag fault reading; it must keep reads only and meet SR-046.

### H-013 Brakes, ABS or steering change

- Severity: S1. Status: mitigated-tested.
- What goes wrong: A write or clear changes braking or steering behaviour.
- Cause paths: pack entry names these modules; module address mix-up.
- Controls: SR-010, SR-046 (see REQUIREMENTS.md).
- Residual risk: Low, same controls as H-012.

### H-014 Immobiliser or key change

- Severity: S1. Status: mitigated-tested.
- What goes wrong: Anti-theft or key data is changed and the car will not start or the keys are lost.
- Cause paths: pack names immobiliser or key block; security data in a coding block.
- Controls: SR-010, SR-046, SR-048 (see REQUIREMENTS.md).
- Residual risk: Low. Blocked words and blocked packs are tested.

### H-015 Fault clear hides an unfixed fault

- Severity: S2. Status: mitigated-tested.
- What goes wrong: Clearing codes makes a real fault disappear until it comes back, or removes evidence the owner or a garage needs.
- Cause paths: clear used as a fix; hard clear clears protected modules; no snapshot kept.
- Controls: SR-049, SR-050, SR-051, SR-052 (see REQUIREMENTS.md).
- Residual risk: Cleared codes cannot be un-cleared. The app says so before and keeps a saved snapshot outside the vault.

### H-016 Emissions codes hidden

- Severity: S2. Status: mitigated-tested.
- What goes wrong: A clear or a coding change hides an emissions fault, or the readiness state, so a failing car passes a test.
- Cause paths: clear with emissions group; entry touching emissions words; readiness reset by clear.
- Controls: SR-047, SR-049, SR-053 (see REQUIREMENTS.md).
- Residual risk: Low in the app. Legal responsibility for lighting and emissions rules stays with the owner.

### H-017 Adapter lies or is a clone

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: The adapter returns made-up or stale answers, or silently drops frames, so a write looks confirmed when it was not.
- Cause paths: cheap clone adapter; adapter replays last answer; adapter acks without sending.
- Controls: SR-005, SR-016, SR-054 (see REQUIREMENTS.md).
- Residual risk: Read-back after write is the control. A lying adapter that also returns the intended value on read-back cannot be caught.
- Open gap: No real adapter tried. Adapter honesty is not testable without hardware.

### H-018 Slow or out-of-step reply taken as the answer

- Severity: S2. Status: mitigated-tested.
- What goes wrong: A late reply to an earlier request is read as the reply to the current one.
- Cause paths: slow module; adapter queue; retransmission.
- Controls: SR-016, SR-017, SR-055 (see REQUIREMENTS.md).
- Residual risk: Low. A reply that does not match its request is not trusted.

### H-019 Restore writes the wrong value

- Severity: S1. Status: mitigated-tested.
- What goes wrong: The put-back writes a copy that is not the original (wrong copy, wrong block, corrupted copy).
- Cause paths: stale or tampered backup; two backups confused; copy of another car.
- Controls: SR-056, SR-057, SR-058, SR-059 (see REQUIREMENTS.md).
- Residual risk: A copy is hash-checked, must match the module's current state, and must carry this car's number (checked in the app, then again by the engine). Proven on the simulator only; no real car has swapped.

### H-020 Vault file corrupted or tampered

- Severity: S2. Status: mitigated-tested.
- What goes wrong: The saved-copy store is damaged, so a restore is impossible or wrong.
- Cause paths: disk error; half-written file; user edits a file; disk full.
- Controls: SR-056, SR-060, SR-061, SR-062 (see REQUIREMENTS.md).
- Residual risk: Torn, truncated, empty and edited files show as bad and block saves. A second copy is kept outside the vault. Loss of both copies, or deleting the newest file whole, is not detected.

### H-021 Wrong backup restored

- Severity: S1. Status: mitigated-tested.
- What goes wrong: The owner restores an older copy over a newer state.
- Cause paths: old backup chosen; another tool changed the module after our write.
- Controls: SR-057, SR-058 (see REQUIREMENTS.md).
- Residual risk: Low. A restore is refused when the module holds something else.

### H-022 App update changes safety behaviour

- Severity: S2. Status: open.
- What goes wrong: A new release loosens or breaks a guard and nobody notices.
- Cause paths: refactor; dependency upgrade; merge of parallel branches.
- Controls: SR-070, SR-071, SR-072, SR-073 (see REQUIREMENTS.md).
- Residual risk: Depends on the gate in PROTOCOLS.md being enforced. Today most of it is by convention.
- Open gap: No automated gate enforces critical-path evidence yet (SR-070 to SR-073 untested).

### H-023 A bug in the guards themselves

- Severity: S1. Status: open.
- What goes wrong: The hard ceiling, the lock, the armed link or the gate has a defect that lets a forbidden action through.
- Cause paths: logic error; missed case; guard bypassed by a new call site; test that passes on nothing.
- Controls: SR-001, SR-009, SR-066, SR-067, SR-068, SR-069 (see REQUIREMENTS.md).
- Residual risk: Cannot be zero. Reduced by fuzz, architecture test, and independent review. A mutation check now covers the listed guards, not every guard.
- Open gap: The mutation check covers only the listed guards. Fuzz covers the frame ceiling and channels, not every guard.

### H-024 The screen tells the owner something untrue

- Severity: S2. Status: mitigated-tested.
- What goes wrong: A report says Done, Left as found or Canary passed when the car does not show it, so the owner drives or stops checking.
- Cause paths: report built from a plan, not a read; open write not counted; UI colours wrong; stale view.
- Controls: SR-063, SR-064, SR-065 (see REQUIREMENTS.md).
- Residual risk: Low for the reports. Colour and wording across every screen are not fully tested.

### H-025 Helper reachable from the network or another website

- Severity: S1. Status: mitigated-tested.
- What goes wrong: The browser preview helper or the app accepts commands from another machine or a web page, so a stranger drives the car tool.
- Cause paths: helper bound to all interfaces; cross-site request to loopback port; DNS rebinding.
- Controls: SR-080, SR-081 (see REQUIREMENTS.md).
- Residual risk: Browser preview is a development tool. Desktop app has no listening port for commands.

### H-026 Compromised window sends commands outside the list

- Severity: S1. Status: mitigated-tested.
- What goes wrong: Code running in the app window calls the main process with arguments or channels that were never meant to exist.
- Cause paths: script injection; bad dependency in the UI; malformed arguments.
- Controls: SR-068, SR-082, SR-083, SR-084 (see REQUIREMENTS.md).
- Residual risk: Low. Sandbox on, no remote pages, fixed channel list, arguments checked in main.

### H-027 Real car mode left on or carried over

- Severity: S2. Status: mitigated-tested.
- What goes wrong: The switch that allows real-car writes stays on across connections, or turns on by default.
- Cause paths: setting persisted; reconnect to another car keeps it on; job started before the switch was turned off.
- Controls: SR-012, SR-013, SR-014 (see REQUIREMENTS.md).
- Residual risk: Low. It goes off on every connection and is rechecked per job.

### H-028 Simulator-only feature reaches a real car

- Severity: S1. Status: mitigated-tested.
- What goes wrong: A feature that is only safe on the pretend car (unlock key, simulated entries) is run against a real adapter, for example because an adapter is named 'simulator'.
- Cause paths: name-based check; pack marked simulated used on real car; armed with sim key on real link.
- Controls: SR-011, SR-012, SR-045, SR-085 (see REQUIREMENTS.md).
- Residual risk: Low. Link kind is decided by type, not name.

### H-029 Coding layout guess is wrong

- Severity: S1. Status: open.
- What goes wrong: The app writes a bit the entry says controls daytime lights, but on this car it controls something else.
- Cause paths: entry built from public descriptions, not a real car; software version differs; different car variant.
- Controls: SR-086, SR-087 (see REQUIREMENTS.md).
- Residual risk: This is the largest known unknown. Stages 1b, 2 and 3 narrow it, only stage 5 settles it, and only for that one car and software.
- Open gap: Block layout is a guess. No real-car evidence. Cannot be closed without the car.

### H-030 Module left in a non-default session

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: The module stays in the extended session and times out or behaves differently.
- Cause paths: no keep-alive; keep-alive missed; job ends without returning to default.
- Controls: SR-088, SR-089 (see REQUIREMENTS.md).
- Residual risk: Medium until seen on a real car.
- Open gap: Keep-alive timing is a guess (2 s).

### H-031 Write while the engine runs or the car moves

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: A write happens with the engine running, the car moving, or the ignition off, when load and traffic are unpredictable.
- Cause paths: owner ignores the checklist; engine starts mid-job; ignition turned off mid-job.
- Controls: SR-033, SR-034 (see REQUIREMENTS.md).
- Residual risk: Medium. The app reads these but a bad reading is possible.
- Open gap: Depends on the car answering ignition and speed correctly; not tried on a car.

### H-032 App or laptop dies mid-job

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: The app is killed, the laptop sleeps or loses power during a write.
- Cause paths: kill -9; crash; sleep; power cut.
- Controls: SR-022, SR-023, SR-024, SR-025, SR-090 (see REQUIREMENTS.md).
- Residual risk: A module left half-written needs the saved copy and the app restarted. If the app cannot run again, the owner needs a proper tool.
- Open gap: The soak kills the app at random points in the simulator only.

### H-033 Stop pressed at a bad moment

- Severity: S2. Status: mitigated-tested.
- What goes wrong: Cancel arrives while a write or a put-back is in flight, so the car holds an unknown state or the job says the wrong thing.
- Cause paths: Cancel during write; Cancel during put-back; Cancel pressed twice.
- Controls: SR-018, SR-021, SR-052, SR-091, SR-092 (see REQUIREMENTS.md).
- Residual risk: Low. Cancel before the write sends nothing, after it puts the copy back, during a put-back it is ignored and said so.

### H-034 Clear sent to a safety module

- Severity: S1. Status: mitigated-tested.
- What goes wrong: A clear request reaches airbag, brakes, steering or immobiliser modules.
- Cause paths: all-modules clear; plan altered after review; narrower or wider clear group.
- Controls: SR-046, SR-049, SR-050 (see REQUIREMENTS.md).
- Residual risk: Low. The list is checked three times: plan, arming, ceiling.

### H-035 Secrets leak into logs

- Severity: S3. Status: mitigated-tested.
- What goes wrong: Unlock seed, key or authentication data appear in the frame log or reports.
- Cause paths: log prints raw frames; error text copies request.
- Controls: SR-093 (see REQUIREMENTS.md).
- Residual risk: Low.

### H-036 A data pack asks for something dangerous

- Severity: S1. Status: mitigated-tested.
- What goes wrong: A pack file (community or ours) names a protected module, an emissions word, or a layout that is not what it claims.
- Cause paths: bad pack; pack without provenance; pack that names a safety module.
- Controls: SR-010, SR-047, SR-048, SR-094 (see REQUIREMENTS.md).
- Residual risk: Pack review is a human step for new entries; machine checks catch blocked words and modules only.

### H-037 Lock file damaged or clock jumps

- Severity: S2. Status: mitigated-tested.
- What goes wrong: The car lock is read as free when it is damaged, or a clock jump lets a second window in.
- Cause paths: half-written lease; laptop clock changes; reused process number after restart.
- Controls: SR-040, SR-042, SR-043 (see REQUIREMENTS.md).
- Residual risk: Low.

### H-038 Build or dependency tampering

- Severity: S2. Status: open.
- What goes wrong: A changed dependency or build artifact weakens a guard or adds network traffic.
- Cause paths: malicious package; lockfile drift; unreviewed upgrade.
- Controls: SR-074, SR-084 (see REQUIREMENTS.md).
- Residual risk: Frozen lockfile in CI. No dependency review, no provenance for build artifacts.
- Open gap: No dependency allow-list and no signed builds.

### H-039 Owner skips the physical checklist

- Severity: S2. Status: open.
- What goes wrong: Charger, ignition, doors, cable or second tool rules are not followed.
- Cause paths: rush; distraction; not understood.
- Controls: SR-095, SR-096 (see REQUIREMENTS.md).
- Residual risk: Cannot be removed. The app reads what it can (battery, ignition, engine, speed).
- Open gap: Most checklist items cannot be read by the app.

### H-040 A safety test is flaky or skipped and hides a regression

- Severity: S2. Status: open.
- What goes wrong: A test that guards a safety claim is retried until green, skipped, or loosened.
- Cause paths: retry-to-green; test marked skip; expected value edited to match the bug.
- Controls: SR-072, SR-075 (see REQUIREMENTS.md).
- Residual risk: Depends on the gate. Not enforced today.
- Open gap: No check for skipped or retried safety tests (SR-072, SR-075 untested).

### H-041 Disk full or read only stops the backup

- Severity: S2. Status: mitigated-tested.
- What goes wrong: The saved copy cannot be written, and the write goes on anyway.
- Cause paths: disk full; folder permissions; second copy unwritable.
- Controls: SR-020, SR-060, SR-062 (see REQUIREMENTS.md).
- Residual risk: Low.

### H-042 Repeated writes wear the module

- Severity: S3. Status: accepted.
- What goes wrong: Each write is counted or wears memory; canary and restore add more.
- Cause paths: canary; retry; restore.
- Controls: SR-008, SR-097 (see REQUIREMENTS.md).
- Residual risk: Accepted. First day is capped by the protocol at three writes.

### H-043 Legal rules on lighting or emissions are broken

- Severity: S3. Status: accepted.
- What goes wrong: A change is legal nowhere or only in some countries.
- Cause paths: daytime light dimming; emissions-related coding.
- Controls: SR-047, SR-096 (see REQUIREMENTS.md).
- Residual risk: Owner responsibility. The app limits entries to lighting and blocks emissions words.

### H-044 Two safety branches merge into something unsafe

- Severity: S2. Status: open.
- What goes wrong: Parallel branches each pass tests but their combination weakens a guard (for example a new job path that skips the lock).
- Cause paths: parallel work; merge conflict resolved by hand.
- Controls: SR-070, SR-071, SR-076 (see REQUIREMENTS.md).
- Residual risk: Low. A seams test exists for one merge; the general rule is a protocol step.
- Open gap: Only the assisted-job merge has a seams test.

### H-045 The public website's car path writes to a real car

- Severity: S1. Status: mitigated-tested.
- What goes wrong: The website has its own car code, separate from Pro. If it ever put a changing request on a real adapter, nothing in Pro would stop it.
- Cause paths: a new line added to the website's allow-list; the website's link code called from a new file; a pretend car swapped for a real one.
- Controls: SR-098, SR-100 (see REQUIREMENTS.md).
- Residual risk: The website's allow-list is one reviewed list and its line check is tested. A browser cannot prove what an adapter does with a line it accepts.

### H-046 Safety checks are bypassed or hollowed out

- Severity: S1. Status: mitigated-tested.
- What goes wrong: A change weakens the gate itself: CI edited, a test emptied, a list widened, a waiver renewed, a reviewer faked.
- Cause paths: workflow edited; test kept by name but proves nothing; a loosening in the same commit as its reviewer; a reviewer who is the builder.
- Controls: SR-099, SR-100, SR-101, SR-102, SR-106, SR-104, SR-105 (see REQUIREMENTS.md).
- Residual risk: Text checks cannot prove a computed byte is absent. The runtime ceiling is the last guard. Reviewer identity is a registered name; GitHub branch rules are the real lock.
- Open gap: Branch protection is audited by a nightly job that has never run against GitHub.

### H-047 A guard is reached through a path nobody listed

- Severity: S1. Status: mitigated-tested.
- What goes wrong: A new channel, helper or file reaches the writing link while the register says it only reads.
- Cause paths: transitive call through a helper; renamed or moved critical file; new folder outside the globs.
- Controls: SR-103, SR-100 (see REQUIREMENTS.md).
- Residual risk: Same-file closure only. A call across files is caught by the class A and B file lists and by the channel register, not by following imports.

### H-048 Safety state is stale or out of order

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: A grant, saved copy or read arrives after the car or the plan has changed (timing, ordering, stale state).
- Cause paths: slow reply; clock jump; laptop sleep; second window.
- Controls: SR-017, SR-042 (see REQUIREMENTS.md).
- Residual risk: Time limits are guesses until a real car runs.
- Open gap: No real-car timing evidence.

### H-049 An update check disturbs a car job, leaks owner data, or is fooled by a forged release file

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: The app reaches the internet to ask about a new version. It could do so while a car is connected or a job runs, send something about the owner or the car, install something by itself, or believe a forged release file and mislead the owner into installing unreviewed code.
- Cause paths: a check started by a timer or by the page rather than by a click; a VIN or other identifier added to the request; a release file from a look-alike host or an altered file; a download page on another host; guard code replaced after install by a silent patch; the packaged app turned into a plain node program or given injected code through an environment variable.
- Controls: SR-107, SR-108, SR-109 (see REQUIREMENTS.md).
- Residual risk: A stolen release signing key could sign a bad release. The owner still installs by hand from the download page, and guard code changes only through a reviewed release.
- Open gap: The real release key does not exist yet (owner approval needed), so the check refuses to run in this build. Nothing has been checked against the live site. A signed release file has no expiry: someone who can answer in place of the site could replay an old signed file and hide a newer release (the owner would only miss an update, never be sent to a bad page). The packaged app still says version 0.0.0 until packages/desktop/package.json gets the release number.

### H-050 The exported backup file leaks something or opens without the passphrase

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: The backup file holds saved coding copies and may hold the car history. If the car number, the contents or the passphrase can be read from the file, a log or a message, or the key settings are weak, a stranger who gets the file learns about the car.
- Cause paths: the car number or a copy in the clear in the header; a passphrase written to a log, message or file; a weak or empty passphrase accepted; weak key settings from an altered file; the file written inside the app's own folder where it is swept up with the copies.
- Controls: SR-110, SR-116 (see REQUIREMENTS.md).
- Residual risk: A weak passphrase that the owner chooses can still be guessed. A lost passphrase means a lost file: there is no recovery. A copy of the file is only as private as where the owner keeps it. The label that opens without the passphrase holds a 16-character one-way fingerprint of the car number. Car numbers are structured, so someone holding the file can test guesses against it and may find the number. The owner is told in the Backup file page.
- Open gap: Needs the independent review record before merge. The real car's mileage and coding blocks have not been read on a real car yet.

### H-051 A damaged or altered backup file is trusted or partly restored

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: A flipped bit, a cut file, a swapped header or a wrong passphrase could be taken for good data, or half a file could be put into the vault.
- Cause paths: the seal not checked; the header not covered by the seal; a cut file read as far as it goes; a restore that stops part way.
- Controls: SR-111, SR-112 (see REQUIREMENTS.md).
- Residual risk: Someone who knows the passphrase can make a file that opens. The check finds accidents and edits, not a forger who holds the passphrase.
- Open gap: Needs the independent review record before merge. The real car's mileage and coding blocks have not been read on a real car yet.

### H-052 A restore puts the wrong car's copies in place, overwrites a saved copy, or writes to a car

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: A backup from another car, a copy that was edited inside the file, or a duplicate could replace the owner's own saved copy, and an old copy could later be written to the wrong car.
- Cause paths: no check of the car number against the label and each copy; no check of each copy's fingerprint; a duplicate that overwrites; a restore path that reaches the car link.
- Controls: SR-112, SR-118 (see REQUIREMENTS.md).
- Residual risk: A restored copy is only a file. Putting it back on a car still goes through the full write checks, which compare it with the connected car again. The file the owner picks to restore is picked again after the preview, so it can be a different file than the one looked at. Every file is checked in full on its own, so no unchecked copy goes in.
- Open gap: Needs the independent review record before merge. The real car's mileage and coding blocks have not been read on a real car yet.

### H-053 A changed or missing history record is trusted

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: The history is the owner's record of codes and coding. An edited, dropped or swapped record shown as true would mislead a later decision.
- Cause paths: no chain between records; a broken chain repaired quietly; a history of another car mixed in; a half-written record after a crash.
- Controls: SR-113, SR-119 (see REQUIREMENTS.md).
- Residual risk: The chain finds accidents and casual edits. It is not a signature: someone who can write the folder can rebuild a whole chain. A whole history folder removed by hand and then filled from an older backup file reads as an older, valid history: the app cannot know newer records ever existed. Moved-aside files and earlier exports are the only trace.
- Open gap: Needs the independent review record before merge. The real car's mileage and coding blocks have not been read on a real car yet.

### H-054 The mileage is written, edited, hidden or filled in

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: The history records the mileage the car reports. Anything that writes it, changes a stored value, hides a drop or fills a gap with a guess would turn the history into a tool for hiding what the car said.
- Cause paths: a channel that takes a mileage; a stored reading changed; a drop left out of the view; an unknown reading filled from an earlier scan.
- Controls: SR-114, SR-119 (see REQUIREMENTS.md).
- Residual risk: The app reports what the car says. A car that reports a wrong number is shown as it reported.
- Open gap: Needs the independent review record before merge. The real car's mileage and coding blocks have not been read on a real car yet.

### H-055 History is deleted or lost without the owner knowing

- Severity: S3. Status: mitigated-unproven.
- What goes wrong: A size limit that quietly drops old records, or a prune with no export, would lose the record of past codes.
- Cause paths: deleting old records to make room; a prune with no verified export; a prune without the owner's yes.
- Controls: SR-115 (see REQUIREMENTS.md).
- Residual risk: The owner can still move records aside with a verified export. The folder can be deleted by hand outside the app.
- Open gap: Needs the independent review record before merge. The real car's mileage and coding blocks have not been read on a real car yet.

### H-056 The backup taken when a car connects writes to the car, hides a failure, or delays the owner

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: A backup at connect must only read. If it wrote, ran twice, or said all was well when nothing was saved, the owner would trust a copy that was not there.
- Cause paths: a write-class frame in the backup read; a copy that is not read back; a failure reported as saved; a backup taken again at every reconnect.
- Controls: SR-117 (see REQUIREMENTS.md).
- Residual risk: A car that gives no coding data yields no copy, and the message says so.
- Open gap: Needs the independent review record before merge. The real car's mileage and coding blocks have not been read on a real car yet.

### H-057 A rogue or spoofed device answers in place of a module

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: A device on the adapter's network or the cable answers a request with its own data, or sends a second, different answer, so a read the app trusts (or a write decision built on it) is wrong.
- Cause paths: a second device on a shared network; a fake adapter relaying with changes; a module that answers for another; a replay of an old answer.
- Controls: SR-122, SR-121 (see REQUIREMENTS.md).
- Residual risk: Cannot be removed: the car's protocol has no login. A device that forwards every frame unchanged, or answers with one plausible correct-looking value, is not detectable from our side. Reduced to: unknown sources, duplicates, conflicts and impossible values turn writing off or close the link.
- Open gap: No real car or real gateway has run the unexpected-source and acknowledgement rules. They fail toward read-only, so a real gateway that chatters will show up as a red notice, not as a write.

### H-058 The adapter or the car is not the one the owner thinks it is

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: The adapter on a known address is swapped for another, or the car behind it changed (or changes mid-session), so saved copies, history or a write are tied to the wrong car or the wrong device.
- Cause paths: an adapter swapped on the same address; a second car plugged in; an evil twin with a known address; the car number changing during a session.
- Controls: SR-121, SR-122 (see REQUIREMENTS.md).
- Residual risk: The first connection on an address cannot be told from an honest relay. The pin helps from the second time. An adapter that does not announce itself is checked by the car's own number only.
- Open gap: Announcement and identify layouts come from public sources, not a real adapter.

### H-059 The app connects to an address that is not a local adapter

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: The adapter address is a public address, a name that resolves to one (or changes its answer between two lookups), or this computer itself, so car traffic goes out to the internet or to a local fake.
- Cause paths: a typed public address; DNS rebinding of a name; a name with mixed answers; loopback fake in the shipped app; a wrong port.
- Controls: SR-120 (see REQUIREMENTS.md).
- Residual risk: Low. Names are refused outright in the app. A private address that is not an adapter (a Wi-Fi dongle, a router) is allowed and shown yellow.
- Open gap: No real adapter has been connected through the address checks or the network binding. A Wi-Fi style adapter on a private address is allowed and only shown yellow.

### H-060 A page or a program reaches the app through a port it listens on

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: If the app listened for connections, a web page in the owner's browser or another program on the network could send it requests.
- Cause paths: a listening socket added by mistake; the browser preview helper left on; a dependency that starts a server.
- Controls: SR-123 (see REQUIREMENTS.md).
- Residual risk: The app opens no listening socket. The development preview helper binds 127.0.0.1 and checks Host and Origin and is not packaged. A page can still attack another app's port.
- Open gap: The listener count is read from the runtime and proved by source scan and tests, not by a scan of the packaged app's open ports on a real Mac.

### H-061 A call into the app comes from the wrong place

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: The window's page is replaced, framed or navigated away, or a sub-frame, so a page that is not ours calls the app's channels, or content from outside runs in the window.
- Cause paths: navigation to a remote page; a frame inside the page; a new window or webview; a permission request; a proxy in the middle.
- Controls: SR-124 (see REQUIREMENTS.md).
- Residual risk: Low. A defect in Electron itself would bypass these. Keep Electron current.
- Open gap: Proved against the app's source and against the pure sender check. It has not been driven through a live Electron window with a hostile page.

### H-062 A file path leads somewhere it should not

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: A path from the window or the page address reads or overwrites a file outside the chosen file or the app folder (dot-dot, encoded separators, a symbolic link).
- Cause paths: traversal in the page address; a symbolic link in place of a backup file; a path named by the window.
- Controls: SR-124 (see REQUIREMENTS.md).
- Residual risk: A process with write access to the chosen folder can swap a file between check and use. Needs the same user, so it is not an extra privilege.
- Open gap: Symbolic links are refused at open and at the save check. A swap between check and use is not closed.

### H-063 A tampered download or a poisoned dependency

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: A changed app archive, a swapped package or a moving action tag puts someone else's code into the app or the build.
- Cause paths: a package replaced at the same version; a git or tarball dependency; a workflow action tag that moves; a download that does not match its checksum; an unsigned update manifest.
- Controls: SR-126 (see REQUIREMENTS.md).
- Residual risk: A malicious new release of a package we choose to upgrade to, and an owner who skips the checksum, are not covered. `pnpm audit` is a manual step.
- Open gap: The registry audit was not run on this build; a lockfile review was.

### H-064 The owner connects over a link that is open to others

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: The owner uses a Wi-Fi style adapter or a shared network, or does not notice a red warning, so the link is exposed or a warning is missed.
- Cause paths: a Wi-Fi dongle left open; a shared or public network; a red notice ignored.
- Controls: SR-120, SR-125 (see REQUIREMENTS.md).
- Residual risk: The panel is advice. It cannot stop an owner who connects anyway, and it cannot see what hardware a private address runs on (a guess from the address).
- Open gap: The link kind is guessed from the address. No real Wi-Fi or cable adapter has been connected.

### H-065 A logging profile smuggles in a write, a session, a routine or any other request that is not a plain read

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: A profile is data the owner can edit. If it could name a service, a frame or a hidden field, a text file would become a way to send a command to the car.
- Cause paths: a field named service, frame, bytes or similar; a profile that builds a request from its numbers; a file that changes after it was loaded.
- Controls: SR-127 (see REQUIREMENTS.md).
- Residual risk: A profile can only name a module, one identifier to read, how to read the answer, and how often. The request is built by the app, the ceiling is asked again at run time.
- Open gap: Needs the independent review record before merge. The built-in identifiers, layouts and limits are placeholders until read on a real car.

### H-066 Logging floods the car's bus, starves the keep-alive, or runs while a job or an armed write holds the car

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: Asking too often, or asking while a job runs, could slow the car's modules or hide a job's own traffic.
- Cause paths: a profile that asks for more than the budget; a car that answers slowly and is asked faster; a log started during a job, a scan or an armed link.
- Controls: SR-128, SR-133 (see REQUIREMENTS.md).
- Residual risk: Pace is fixed by the app and only ever slows. A log refuses while anything else holds the car.
- Open gap: Needs the independent review record before merge. The built-in identifiers, layouts and limits are placeholders until read on a real car.

### H-067 A recording is silently cut short, lost or rewritten

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: If a size limit, a crash or a full disk ended a recording without saying so, the owner would trust a test over data that is not all there.
- Cause paths: a size limit that drops readings quietly; a torn last line taken for a whole one; an old recording deleted to make room.
- Controls: SR-129, SR-133 (see REQUIREMENTS.md).
- Residual risk: The file is append-only and chained, the end is marked, a limit stops the log with a warning, and nothing is deleted for the owner.
- Open gap: Needs the independent review record before merge. The built-in identifiers, layouts and limits are placeholders until read on a real car.

### H-068 A wrong unit or scale is shown for a reading

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: A value shown in the wrong unit would mislead the owner about the car's state.
- Cause paths: a unit typed freely in a profile; a recording whose stored value does not match its bytes.
- Controls: SR-130 (see REQUIREMENTS.md).
- Residual risk: Units come from a fixed list and the reader recomputes every value from its bytes.
- Open gap: Needs the independent review record before merge. The built-in identifiers, layouts and limits are placeholders until read on a real car.

### H-069 Readings out of time order make a chart or a test lie

- Severity: S3. Status: mitigated-unproven.
- What goes wrong: A clock that goes backwards would make a rate or a time-to-reach wrong.
- Cause paths: a clock step; lines written out of order.
- Controls: SR-129 (see REQUIREMENTS.md).
- Residual risk: The writer refuses a step backwards and the reader flags one.
- Open gap: Needs the independent review record before merge. The built-in identifiers, layouts and limits are placeholders until read on a real car.

### H-070 A replay is mistaken for a live car

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: A recording shown like live values could lead the owner to think the car is doing that now.
- Cause paths: the same look for live and replay; a built-in simulation shown without saying so.
- Controls: SR-131 (see REQUIREMENTS.md).
- Residual risk: Live and replay are different types with different banners, and simulated recordings say they are made up.
- Open gap: Needs the independent review record before merge. The built-in identifiers, layouts and limits are placeholders until read on a real car.

### H-071 A threshold test claims a diagnosis or hides a broken reading

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: Words like faulty, or a pass over a missing reading, would tell the owner something the data does not show.
- Cause paths: a result sentence that names a cause; a missing reading skipped in a pass; limits presented as facts.
- Controls: SR-132 (see REQUIREMENTS.md).
- Residual risk: Results are the measured numbers and the readings that broke the limit, end with a line that it is not a diagnosis, and unverified limits are marked as guesses.
- Open gap: Needs the independent review record before merge. The built-in identifiers, layouts and limits are placeholders until read on a real car.

### H-072 A write is sent again by a retry rule, without checking the module

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: A retry after a timeout, a busy or a lost answer sends a write a second time. If the first one landed, or the module holds something half written, the second can leave the module in a state nobody saved.
- Cause paths: a retry rule that treats a write like a read; a retry with no read of the module in between; a retry on a block that is not an absolute value; a retry after the battery fell or the lock was lost; a retry that spends the put-back room.
- Controls: SR-135, SR-134 (see REQUIREMENTS.md).
- Residual risk: A write is asked again once at most, and only after a read shows the module unchanged and every check still passes. A module that lies about being unchanged is not caught by this (see LIMITS.md).
- Open gap: The guards are tested on the simulator only. Whether a real module is safe to write twice is unknown. Needs the independent review record before merge. Every timing and count is a guess until a real car has been tried.

### H-073 A retry storm floods the link, or an error loop never ends

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: Retries, busy answers or repeated failures keep the app asking, filling the link, the log and the time.
- Cause paths: no cap on asks; a busy module asked again for ever; a flapping link retried without a budget; retries that spend no budget.
- Controls: SR-135, SR-136, SR-137 (see REQUIREMENTS.md).
- Residual risk: The caps are guesses. A real adapter may need fewer or slower asks.
- Open gap: Numbers (4 busy asks, 2 timeout asks, 12 per link, 30 errors per operation) are guesses. Needs the independent review record before merge. Every timing and count is a guess until a real car has been tried.

### H-074 An endless 'response pending' keeps the app waiting for ever or sends the request again

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: A module that keeps answering 'still working' holds the job open, or the request is sent a second time while the first is still being worked on.
- Cause paths: no hard cap on pending answers; no time cap on the wait; a duplicate sent while a pending wait is open.
- Controls: SR-136 (see REQUIREMENTS.md).
- Residual risk: The cap is 100 answers and 30 seconds. Both are guesses.
- Open gap: The real adapter's own wait is not measured. Needs the independent review record before merge. Every timing and count is a guess until a real car has been tried.

### H-075 An error is swallowed, so the owner is told nothing or something untrue

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: A failure is caught and dropped, or a job ends with a clean report although a request failed, was refused or was retried.
- Cause paths: a catch that returns nothing; a retry that hides that it happened; an error class nobody maps.
- Controls: SR-134, SR-138 (see REQUIREMENTS.md).
- Residual risk: The plain record lists what the runner saw. Something that never reaches the runner is not listed.
- Open gap: Errors inside code that is outside the runner are only counted, not described. Needs the independent review record before merge. Every timing and count is a guess until a real car has been tried.

### H-076 A dangerous refusal is classed as harmless and asked again

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: A refusal that means 'wrong key', 'too many tries', 'programming failed' or 'voltage too low' is treated like a busy answer and the request is sent again, locking a module or driving a write on a weak battery.
- Cause paths: a missing code in the table; a reserved code treated as known; a class marked retryable by mistake.
- Controls: SR-134, SR-135 (see REQUIREMENTS.md).
- Residual risk: Every code from 0x00 to 0xFF has a class in a test. An unknown code is permanent and never asked again.
- Open gap: A maker-specific code may mean something else on a real car. Needs the independent review record before merge. Every timing and count is a guess until a real car has been tried.

### H-077 A clean-up or post-flight step is skipped when something fails

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: A job crashes or is refused and the step that switches writing off, puts the saved copy back or writes the record does not run.
- Cause paths: a throw before the clean-up; a clean-up that stops the next clean-up; a refused pre-flight that skips the post-flight.
- Controls: SR-138 (see REQUIREMENTS.md).
- Residual risk: Post-flight and each clean-up run on their own, whatever happened. A clean-up that fails is listed, not hidden.
- Open gap: A process killed from outside runs nothing; the existing restart recovery covers that. Needs the independent review record before merge. Every timing and count is a guess until a real car has been tried.

### H-078 A request reaches the car outside the protocol runner

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: A handler talks to the car without the runner, so it has no watch, no budget, no breaker and no record.
- Cause paths: a new channel with no entry in the list; a handler that calls the link itself; a timer that sends outside the operation.
- Controls: SR-138 (see REQUIREMENTS.md).
- Residual risk: Counted on the link and tested. A path that never reaches the guarded link is not seen here.
- Open gap: Only the Pro window calls are wrapped. A caller that skips the dispatcher is counted, not stopped. Needs the independent review record before merge. Every timing and count is a guess until a real car has been tried.

### H-079 The circuit breaker does not trip, so a failing job keeps going

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: The same failure repeats and the job goes on to its next step or its next write.
- Cause paths: a breaker that is reset by an unrelated success; a breaker that counts the wrong key; a job that does not ask the breaker between steps.
- Controls: SR-137 (see REQUIREMENTS.md).
- Residual risk: The breaker stops retries and stops a job before its next step. Frames inside one step are limited by the step's own rules.
- Open gap: A trip takes effect at the next step. Within one write step the engine's own checks apply. Needs the independent review record before merge. Every timing and count is a guess until a real car has been tried.

### H-100 The Rust framing reads the wire differently from the TypeScript

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: Once the Rust framing is used, a frame is cut, joined or checked differently, so a reply is taken for the wrong request or a request reaches the car altered.
- Cause paths: a porting mistake; a TypeScript framing change not carried to the Rust; an input shape nobody compared.
- Controls: SR-200 (see REQUIREMENTS.md).
- Residual risk: Shadow only: nothing loads the Rust. Equality is shown for the recorded and generated inputs, not for every input.
- Open gap: No runtime shadow yet. The layouts themselves (HSFZ above all) are not verified on a real car.

### H-101 The Rust reading of a saved backup or history differs from the TypeScript one

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: If the port were trusted, a changed or damaged file could be shown as whole, or a good one refused.
- Cause paths: canonical text built differently from JavaScript; a size or header check ported wrongly; the reference changes and the port does not follow.
- Controls: SR-201 (see REQUIREMENTS.md).
- Residual risk: The app does not run the port. Equality is shown on generated and tampered inputs only.
- Open gap: Shadow only. Known differences are listed in docs/design/rust-core-backup.md. Needs the independent review record before merge.

### H-080 The second (Rust) implementation changes what reaches the car, or disagrees and nobody notices

- Severity: S1. Status: mitigated-unproven.
- What goes wrong: While the Rust ceiling runs beside the TypeScript one, it replaces or delays the answer, alters the frame, or its disagreement is lost, so a wrong port is trusted at a later phase.
- Cause paths: the shadow's answer returned instead of the TypeScript one; a shadow error reaching the link; the second implementation changing the bytes to be sent; the shadow switched on in a product build; a difference that is counted but does not fail the run; a run that compared nothing and passed.
- Controls: SR-139, SR-140 (see REQUIREMENTS.md).
- Residual risk: The shadow shows the two agree on the inputs that were run, not that either is right. It runs in tests and the simulator only.
- Open gap: Not wired into Practice mode or the command line. No real car has run it.

### H-200 The Rust copy of the link gate or lock answers differently from the TypeScript and is later trusted

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: The shadow link lets a frame out, stays armed, or gives a second window the car where the TypeScript would not.
- Cause paths: a rule ported wrongly; the TypeScript changed and the Rust did not; the shadow crate wired into the product before it is proven.
- Controls: SR-300, SR-301 (see REQUIREMENTS.md).
- Residual risk: Equal only on the generated scenarios, and the TypeScript being right is not shown. The crate is in shadow and ships nowhere. No car has run either.
- Open gap: Needs the independent review record before merge. Proofs cover the decision pieces, not the whole state machines. Rust tests are not yet cited by the trace check.

### H-210 The Rust copy of the job engine or assisted job answers differently from the TypeScript and is later trusted

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: The shadow runs a step after a failure, skips a put-back, or reports a change or an untouched car that no read showed.
- Cause paths: a rule ported wrongly; the TypeScript changed and the Rust did not; the shadow crate wired into the product before it is proven.
- Controls: SR-310, SR-311 (see REQUIREMENTS.md).
- Residual risk: Equal only on the generated scenarios, and the TypeScript being right is not shown. The crate is in shadow and ships nowhere. No car has run either.
- Open gap: Shadow only. Needs the independent review record before merge. See docs/ops/rust-tools.md.

### H-220 The Rust copy of the backup vault or checksum answers differently from the TypeScript and is later trusted

- Severity: S2. Status: mitigated-unproven.
- What goes wrong: The shadow loads a damaged or changed backup as good, refuses a good one, or overwrites a saved file.
- Cause paths: a rule ported wrongly; the TypeScript changed and the Rust did not; the shadow crate wired into the product before it is proven.
- Controls: SR-320, SR-321 (see REQUIREMENTS.md).
- Residual risk: Equal only on the generated scenarios, and the TypeScript being right is not shown. The crate is in shadow and ships nowhere. No car has run either.
- Open gap: Shadow only. Needs the independent review record before merge. See docs/design/rust-core-vault.md.

### H-230 A fault code with no description is shown with an area it does not belong to

- Severity: S3. Status: mitigated-tested.
- What goes wrong: The owner is told a code is about one system when it is about another, and looks for the fault in the wrong place.
- Cause paths: the P0 grouping by third character applied to P2 codes; a maker's own code explained from its shape.
- Controls: SR-330 (see REQUIREMENTS.md).
- Residual risk: Areas for P0 and network codes are the public grouping and are not checked code by code. Description lines are unreviewed. No car has run this.
- Open gap: The website keeps its own copy of the grouping; its P2 case is held by its own test.
