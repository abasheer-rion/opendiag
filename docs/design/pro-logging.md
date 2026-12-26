# Pro logging: profiles, recordings, tests

Read only. Nothing here writes to a car. Status: built, not read on a real car. Every identifier, layout and limit in the built-in profiles is a placeholder or a guess and says so.

## Profile

A named list of signals. Each signal: module address, one data identifier (service 0x22), how to decode the answer (type, byte order, byte, scale, offset, unit from a fixed list), a rate. Also: duration or until stopped, markers (triggers), and threshold checks.
- Built-in profiles are marked unverified. Ids of the owner's own start with `my-`.
- Own profiles live in `log-profiles.json` in the Pro data folder: at most 64 KB and 20 profiles, strict schema, unknown fields refused. Names that could carry a request (service, frame, bytes, routine, write, session, key, seed, flash, clear, coding and similar) are refused by name.
- Checked at load and again when a log starts and per request. The only frame a profile leads to is `22 hi lo`, and the ceiling is asked again.

## Scheduler

One request in flight. Total budget 10 per second (the ENET plan allows 25), never closer than 40 ms, which is not below the data browser's own gap. A profile asking for more is slowed in proportion and the skipped or slowed signals are named. Replies that get slower double the interval, up to 8 times, and it never speeds up again. Three silences stop the log, three refusals drop that signal, three busy answers stop it. It stops for the owner, a job, a lost link, a full file or a failing disk, with a reason in plain words. It does not start while a job, scan, read or armed link holds the car, and it holds the same lock while it runs. A signal the session would not read (a protected module on a real car) is skipped and named. Real achieved rate is recorded per signal.

## File (`.odlog`, "opendiag.log/1")

Newline-delimited JSON. Header (profile as run, signal layouts, origin: car, practice car or built-in simulation, car key = 8 hex of a hash of the VIN, never the VIN). Then one line per reading `{n, ms, s, q, raw, v?, h}`, where `h` is the first 16 hex of sha256 over the previous hash and this line. Then a footer with rows, the stop reason, warnings and the last hash.
- Created whole under a temporary name and linked into place. Appended with write-only, append-only, no create. Never rewritten, renamed or deleted by the app.
- A torn last line is ignored and shown as "interrupted". A broken chain, a value that does not match its bytes, time going backwards, or an unknown newer format is reported with the line, and what follows is not shown.
- Limits: 16 MB a recording (4 KB kept for the footer; at the limit the log stops and writes a warning), 512 MB for the folder (new recordings are refused with a message; nothing is deleted).
- Folder mode 700, files 600. CSV export only through the system save dialog, outside the app folders, never over a file; cells starting with = + - @ get a leading apostrophe.

## Tests (thresholds)

Within a range for a time, reaches a value within a time, spread between signals. Result: pass, warn (near the limit), fail, or no data, with exact numbers and up to 8 readings that broke it. A missing or refused reading is never skipped silently. Every result ends: "This is what was measured. It does not say what is wrong." Limits can be edited per run and are marked as guesses for unverified profiles.

## Replay

Any recording and three built-in simulated ones open as a replay. Live and replay are different types; a replay always carries "Replay of a recording. Not a live car." and its origin. Simulated recordings say they were made up by the app.

## History link

A finished log is a note in the car history with a pointer (file, rows, last hash, stop reason). The readings stay in the file. Old apps read the note as plain text.

## Threat model

- A text file that makes the app send a command: refused by name, unknown fields refused, frame rebuilt by the app, ceiling asked again.
- Flooding or starving the bus: fixed budget, minimum gap, back-off, holds the lock.
- A quiet loss of data: append-only chain, footer, written warnings, no deletion.
- Wrong unit shown: fixed unit list, values recomputed from bytes.
- A replay taken for the live car: separate types and banners.
- A test that sounds like a diagnosis: fixed closing sentence, numbers only.
- A recording file written by someone else (independent review): its header is put through the same profile check a profile file gets, its end marker is checked and its stop words come from the app, a link, pipe or folder with a recording's name is not followed, a file past the size limit is not read into memory, and one bad file never takes the list down.
- A check that passes quietly: readings marked outside the usual range are left out of the checks, so a pass says how many were left out and shows as "close to the limit" instead.
- A rule saved while a log runs: the allowed list is asked again before every request, so a read-skip rule takes effect at once and the recording says so.
- Known and accepted: the gap between two requests is counted from the start of one to the start of the next, as in the data browser, so a slow answer can be followed at once by the next request. The busy count is for the whole log, not in a row. A stray reply is not counted separately from a refusal.
Not covered: what a real car answers for these identifiers, which is unknown until it is read.
