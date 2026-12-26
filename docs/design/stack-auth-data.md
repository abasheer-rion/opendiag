# Stack, sign-in and saved data (audit)

Audited 2026-12-24 from the code on `origin/main` (commit fa2bd3a), on branch `data-history-design`. This describes what the code does today. "Not built" means not built. "Unverified" means I did not run or read enough to be sure.

Hard limits that this doc must not weaken (owner-approved): no flashing, programming, bootloader or security-access bypass in the product. Emissions codes are never hidden. Airbag, ABS, steering and immobiliser are read only. Every write goes through the lock, a verified backup, the checklist, the armed link and the hard ceiling. The VIN is never sent to third parties. No personal data in public content.

Related: [failsafe-coding-spec.md](failsafe-coding-spec.md), [read-and-write-rules.md](read-and-write-rules.md), [fault-handling.md](fault-handling.md), [data-schema.md](data-schema.md), [architecture.md](../archive/design/architecture.md), [../ops/website.md](../ops/website.md), [../../supabase/README.md](../../supabase/README.md).

## 1. The stack

| Piece | What it is | Where |
|---|---|---|
| Language | TypeScript only, ES modules. Node runs `.ts` files directly (Node 22.18 or newer, no build step for tests and CLIs). | `package.json`, `tsconfig.json` |
| Packages | `core` (protocols, scan, backup, store, Pro engine), `lab` (write engine, journal, twin), `sim` (simulated cars, soak tests), `cli`, `ui` (design tokens and components), `app` (read-only React app), `site` (public website and web coder), `desktop` (Electron shell plus Pro). | `packages/*` |
| UI | React 19.3.1, Vite 8.3.8, plain CSS with tokens. Fonts Inter and Roboto Mono, self-hosted. | `packages/ui`, `app`, `site`, `desktop/pro-ui` |
| Desktop | Electron 45.6.1, packaged with `@electron/packager`. Two windows: read-only app, and Pro. | `packages/desktop` |
| Account service | Supabase (Postgres, auth, row level security), via `@supabase/supabase-js`. Auth emails sent through Resend (named in the privacy page). | `supabase/`, `packages/site/src/coder/account` |
| Hosting | Cloudflare (Pages) for the site. Headers in `packages/site/public/_headers`. | `docs/ops/website.md` |
| Package manager | pnpm workspace. Only `app`, `cli`, `desktop`, `site`, `ui` are workspace members; `core`, `lab`, `sim` are plain folders imported by relative path. | `pnpm-workspace.yaml` |
| Native add-ons | Bluetooth and USB add-ons are off by default. | `pnpm-workspace.yaml` |

Everything above is TypeScript and open tooling, but three pieces are outside services we depend on, not our own hardware: Supabase (accounts), Resend (auth email) and Cloudflare (hosting). No Rust is present in the repo today, although [architecture.md](../archive/design/architecture.md) still describes a Rust core (stale, see gaps).

### Test runners and commands

- `pnpm test` runs `node --test "packages/*/test/*.test.ts"`: the built-in Node test runner, no extra framework.
- `pnpm typecheck` runs `tsc` over root, app, desktop, site and ui. **Not run in this audit.** CI (`.github/workflows/ci.yml`) does run typecheck, the site and app builds, `pnpm test`, `pnpm sim:smoke` and a link check (read in review).
- `pnpm lint:dtc` (fault-code list lint), `pnpm sim` and `pnpm sim:smoke` (simulator soak) exist.

### Result of this audit's run

`pnpm test` on a clean worktree of origin/main: **1455 tests, 1455 pass, 0 fail, 0 skipped, 238 s** (figure from the audit run; not re-run in the review pass, and the output file is not in the repo, so treat it as unverified here).

### UI tests that exist, and what they enforce

Counts are by file; the list is of tests found in the repo, all of which ran green above.

| Test file | What it enforces |
|---|---|
| `ui/test/tokens.test.ts` | Every `var(--x)` used is defined; one theme (dark) and eight series colours; reduced-motion block exists; no raw durations, no `linear`, no `transition: all`; only transform, opacity and clip-path animate; press .97 over 150 ms, pop .95, exit shorter than enter, stagger 30 ms; no inline style, no money or good/bad colours; only Inter and Roboto Mono, self-hosted with OFL texts. |
| `ui/test/listbox.test.ts` | Dropdown arrow, Home, End, page keys and typeahead; placement flips and stays on screen; card height cap. |
| `ui/test/format.test.ts`, `helpers.test.ts`, `sort.test.ts` | Number and date formatting, helper functions, sorting. |
| `app/test/motion.test.ts` | Per stylesheet: no layout property animated, a reduced-motion block, nothing over 300 ms, no linear easing; timings only come from library tokens. |
| `app/test/app-fonts.test.ts` | Fonts declared through tokens, only the two allowed families lead, no remote font requests, licence texts ship, old font gone. |
| `app/test/no-store.test.ts` | The read-only app imports nothing that writes files or clears faults, loads packs only through the checked loader, never calls the online VIN lookup, never fetches. |
| `app/test/screen.test.ts` | Navigation rules, status words, fault list, no clear or write action on any screen, accessible info button, no inline styles (CSP), no colours or fonts of its own. |
| `site/test/motion.test.ts` | Simulator determinism, count-up and stagger maths, reduced motion rules, motion tokens match code, CSS never animates layout. |
| `site/test/flicker.test.ts` | Pages draw before first frame, background does not change shade on mount, page change finishes entrances only, car light is a plain overlay that stops off screen, recalls load last so nothing shifts, Library has no entrance animation and holds row height. |
| `site/test/shell.test.ts` | Yellow only as the mark and AA contrast for text, links, focus and warnings; no old blue; always-dark theme with nothing offering a choice; signed-in state read from the saved session alone; no scroll bounce; text fade-in off for reduced motion. |
| `site/test/basics.test.ts`, `site.test.ts`, `legal.test.ts` | security.txt valid, icons exist, headers cover this host only, every page describes itself and has an error screen, no inline style or script, copy never promises safety or claims a real-car run, legal pages linked and agreed at sign-up, no personal email, hosts named. |
| `site/test/route.test.ts` | Every page, tab and feature has an address that reads back; old addresses work. |
| `site/test/account.test.ts`, `account-page.test.ts`, `register.test.ts` | Account flows and the car cap (see section 3). |
| `site/test/vault.test.ts` | Browser vault limits, name cleaning, damaged records refused, memory-only fallback, undo never overwrites newer records, backups restore leaves service counters alone. |
| `desktop/test/pro-ui-controls.test.ts`, `pro-mvp-ui.test.ts`, `pro-assist-ui.test.ts`, `pro-expert-console.test.ts` | Pro screens: Cancel states and wording, countdown speech thresholds, stopped put-back wording, the assisted job screen has no skip or loosen control, uses status colours with a word and icon, no inline styles or hex colours, no `linear`. |

Not covered by any test I found: a real-browser visual or screenshot test of the site or the Pro screens. All UI tests read source, CSS and pure functions.

## 2. Sign-in (auth)

### The website (`packages/site`, the "coder")

- **Accounts are optional.** The coder works signed out; cars and scans stay in the browser. Signing in only adds cars saved to the account and "Download my data" ([supabase/README.md](../../supabase/README.md)).
- **Service:** Supabase auth, PKCE flow, `detectSessionInUrl: false` so an email link is only spent when the reader presses Continue (`account/client.ts`).
- **Ways in** (`account/AuthFlow.tsx`): email plus password; or a one-time numeric code by email (`shouldCreateUser: false`); sign-up with password and a tick-box to agree to the terms; email confirmation required; password reset by emailed code or link; change password signs out other sessions.
- **Password rules** (`account/rules.ts`): at least 10 characters, a letter and a number, at most 72 bytes. Same wording for unknown and known addresses so accounts cannot be probed. 30 s gap between emails; server 429 is handled.
- **Email templates** in `supabase/templates/`, link form `?token_hash=...&type=...`.
- **Keys:** the page ships a Supabase project URL and a publishable key (`VITE_SUPABASE_URL`, `VITE_SUPABASE_KEY`, both public by design). The service role key and database password are never in the repo; the README says so. Protection is row level security, not secrecy.
- **Session storage:** supabase-js keeps the session (access and refresh token) in browser `localStorage` under `opendiag.coder.session`. Public pages read only whether that key holds an access token (`lib/signedin.ts`), so they never load the auth library. Email-link sessions are memory only (`linkClient`, key `.link`). Settings export skips every key starting with that name (`settings/device.ts`). Sign-out also deletes the last unregistered OBD read.
- **Pages gated:** none are hard-gated. Every coder page opens signed out. The account page (`#account`) shows the sign-in flow when signed out. Registering a car to an account needs a session; the database refuses anyone else.
- **Roles:** the first migration defines `app_role` (contributor, reviewer, maintainer), `profiles`, `contributions`, `reviews`, `releases` for the community data-pack flow ([data-schema.md](data-schema.md)). No site code reads or writes those tables (searched `site/src`: no hits for `contributions`, `profiles`, `app_role`). There is no admin UI. Owner access is through the Supabase dashboard.
- **Demo:** `#demo` runs a fixed simulated BMW M3 (F80). It stores only the chosen car in `sessionStorage` (key `opendiag.coder.demo`) and a view choice; it never reaches the account. An email link or adding or connecting a car always opens the real app instead.
- **Delete account:** `delete_own_account()` (security definer) removes the auth user and, by cascade, their cars. Settings "Erase" clears browser data and signs out but does **not** delete the account (it says so).
- **Not built:** multi-factor sign-in, sign in with a provider, a server-side session list, an audit log for account actions, rate limiting beyond Supabase defaults (unverified), admin or reviewer screens.

### The Pro desktop app (`packages/desktop`, `desktop/src/pro`)

- **No account, works offline.** There is no sign-in, no token, no network call from the Pro or read-only desktop code (searched `desktop/src` for fetch, supabase, https: no calls). The window loads only a custom `opendiag://app` scheme with a Content-Security-Policy of `connect-src 'none'`; other URLs, popups, webviews and navigation are cancelled (`security.ts`, `pro/main.ts`, `pro/web-guard.ts`). Unverified: whether the Pro window applies the same CSP string as the read-only window (it shares `WEB_PREFERENCES` and `lockDownSession`; I did not read `lockDownSession` line by line).
- **Authority comes from the owner at the keyboard**, not an identity: Real car mode is a per-session switch, off at start and after every connect; it needs the owner to confirm F-series and the body module (FEM) to answer; unverified entries need the exact sentence "I will test this on my car" (`core/src/pro/gate.ts`). A per-car lock stops two windows writing at once.
- **Not built:** Pro sign-in, licensing, account sync of backups or history, signed installers (unverified, not found in `desktop/scripts`).

### The read-only web app and CLI

- `packages/app` has no auth and, by test, no network. It keeps a small amount in `localStorage` (`app/src/Live.tsx`, `data/memory.ts`).
- `packages/cli` has no auth. It saves backups to `~/.opendiag/backups` unless `--store` says otherwise (`cli/src/store-cmds.ts`).

## 3. Saving data

### 3a. Site and account (Supabase)

Migrations: `supabase/migrations/20261120000000_init.sql` (community tables) and `20261213000000_vehicles.sql` (saved cars). Row level security is **enabled on every table in both files** and every grant starts from `revoke all ... from anon, authenticated`. Verified by reading the SQL. Not verified: the state of the live project (I did not query it), and `supabase/rls_check.sql` was not run in this audit.

| Table | Columns | Who can do what |
|---|---|---|
| `vehicles` | id, user_id, code, model, year, fuel, tune, **vin (optional, full 17 characters)**, created_at | Owner only: select, insert (column list excludes user_id), delete. No update at all. 20 cars per account (trigger with advisory lock). Unique VIN per account. |
| `profiles` | id, handle, role, attested_rights, created_at | Read and update own row; cannot change own role. |
| `contributions` | pack/module/entry data (jsonb up to 64 KB), status, license | Authors manage their own drafts; reviewers read non-drafts. Unused by the site. |
| `reviews`, `attachments` | review verdicts; pointers to files | Reviewers only; not on own work. Unused by the site. |
| `releases` | signed pack hashes | Public read, no client write. |
| `audit_log` | actor, action, subject, at | RLS on, no grant to clients (written by service role only). |

What is stored about cars on the account: chassis code, model, year, fuel, tune and **the full VIN when the owner enters one**. The task asked whether we never store a full VIN: we do, on the account, if the owner registers a car with one. The privacy page says so ("VIN"). Nothing else about a car is on the server: no scans, fault codes, mileage, coding values or backups. Whether Supabase counts as a "third party" under the owner's rule is a decision for the owner; see the gaps.

Account data per Supabase auth: email, password hash, timestamps. Account export is a JSON file ("Download my data": email, registered cars, this browser's cars).

### 3b. Website and web app in the browser (nothing leaves the device)

| What | Where | Format and rules |
|---|---|---|
| Garage (cars, current car, VIN) | `localStorage` `opendiag.coder.garage` (`garage/garage.ts`) | JSON, checked on read; damaged cars dropped. |
| Scans: VIN, **odometer**, engine codes (stored, pending, permanent), freeze frame, readiness, every module found with identification and fault records | `localStorage` `opendiag.coder.scans` (`car/history.ts`) | JSON list, newest first, **limit 20; older ones are dropped** to make room. Unreadable list is moved to `opendiag.coder.scans-unreadable`, not overwritten. If storage refuses, held in memory with a "download" offer. |
| Last OBD read before registering | `opendiag.coder.obd-read` | Expires after 1 hour; cleared on sign-out. |
| Service log, documents, photos | IndexedDB `opendiag.coder` stores `docs`, `log`, `photo` (`records/db.ts`) | Limits 10 MB a file, 100 MB total, 200 documents. Memory only if the browser gives no database, and it says so. |
| Data logs, sensor selection, battery notes, view choices, preferences, simulated-car settings | `localStorage` | JSON. |
| Simulated-car coding backups | `localStorage` `opendiag.coder.backups` (`coding/backups.ts`) | Keeps 20. Check code is FNV-1a: catches damage, not a signature (its comment says so). Applies to the simulated car only in the web app. |

Settings has "Data on this device": **export** everything starting with `opendiag.` (minus session keys) plus all IndexedDB records as one JSON file, and **erase** (also signs out). Recorded sensor values live in the open tab until downloaded (privacy page).

### 3c. Pro desktop: folder layout, files and formats

Root: `app.getPath("userData")/pro` (on a Mac, under `~/Library/Application Support/<app name>/pro`; exact name unverified). All folders are created mode 700 and files mode 600.

| Path under `pro/` | What | Format and safety |
|---|---|---|
| `vault/NNNNNN-<kind>.json` | The backup vault. Kinds: `fault-snapshot`, `adaptations` (car list), `coding-backup`, `clear-report`, `coding-change`, `checklist`, `srs-snapshot`. | One JSON file per entry. Each holds the VIN (or null), time, payload, `payloadSha256`, `prev` (hash of the entry before) and `sha`: a **SHA-256 hash chain**. Written whole (temp file, fsync, rename), then read back and compared, then re-loaded and re-hashed. Never overwritten (number clash is an error). The app never deletes them (comment in `disk.ts`; no unlink on vault names). A damaged file blocks new saves ("nothing was changed on the car"). |
| `vault/checklists/`, `vault/srs/` | Checklist results; airbag read snapshots | Same vault class and rules. |
| `vault/*` lease files | Car lock leases | Created exclusive and whole by link; removed on release. The vault reader ignores them. `probe.tmp` is rewritten in place to test writability and free space. |
| `write-journal.ndjson` | Every write step of the lab engine | Append-only, hash-chained, **fsync before the bytes leave for the adapter**; a torn last line is ignored and trimmed on the next append (`lab/src/journal.ts`). Stopped put-backs are read from here. |
| `jobs.ndjson` | Job and lock events | Same journal class. |
| `profiles.json` | Saved connections: host, port, addresses, timing. "No secrets" (contract comment). Up to 24; re-validated on read. | Temp file then rename, mode 600. |
| `rules-<VIN>.json` | Per-car "skip these modules or identifiers" rules for the data browser. The filename contains the **full VIN**. | Temp file then rename; checked on save and on read. |
| `~/Documents/OpenDiag backup copies/*.json` | **Second copy** of every saved backup, car list and fault snapshot, outside the vault (`core/src/pro/mirror.ts`). | One file per save, named by time, kind and hash; never overwritten; read back and compared before the job goes on; never deleted by the app; nothing reads it during a job. Contents include the full VIN. |

Not stored anywhere in Pro today (code searched): **mileage**, a history of fault codes per connect, a "last coded" marker. Odometer is only a readable sensor (`core/src/sensors.ts`, PID 0xA6); Pro refuses coding options whose label, id, category or tags contain "odometer" or "mileage", and any option on a blocked module class (`lab/src/policy.ts` word list, `core/src/pack-policy.ts`). That is a **word match on pack options, not a block on a mileage data identifier**: the hard ceiling (`core/src/pro/ceiling.ts`) allows a 0x2E write to any block a grant lists. A pack entry that wrongly names a mileage block with innocent words would not be caught by the word list. Not tested against that case; see open items. Fault snapshots are saved only **before a clear** and by the airbag investigator. Vault entries do give a coding-change history (`coding-change` with from/to values, backup hash, time), which is the only "when was this last coded" record, and only for jobs run in this app on this computer.

CLI store (`core/src/store.ts`, default `~/.opendiag/backups`): `index.json` with a check code over the entry list, then `v1/<vehicle-hash>/0x<module>/<time>-<id>.json`. The VIN is not used in paths (a one-way 16-hex id is). Files are never edited after writing; an index from a newer layout is refused; `backups verify` checks every file hash. The oldest backup of each module is flagged `first_seen` (the "factory coding" entry). `exportSanitised` makes a shareable copy: VIN replaced by a one-way hash, serials dropped unless asked, adapter address removed, and a backup that holds the VIN or serial block itself is refused.

What is deleted, and when:

- Pro vault, mirror and journals: **never by the app**. The owner deletes by hand (and per the dev box rules, deleting needs approval; move to `_to_delete`).
- Site/web: owner presses Erase or deletes an item; scans over 20 and simulated backups over 20 are dropped automatically; the 1-hour unregistered read expires.
- Account: owner deletes a car or the account.
- Temp files: a failed atomic write removes its own temp file.

## 4. Backups

### What exists today

1. **Verified vault backup before any write.** `planCoding` reads the module's blocks twice, saves a `coding-backup`, reloads it and re-hashes (`desktop/src/pro/coding.ts` lines ~297 to 316). The review step also saves the car and module list (`adaptations`). A failed save stops the job with nothing sent. A clear saves a `fault-snapshot` first (`core/src/pro/clear.ts`).
2. **Copy outside the vault.** The mirror folder in Documents, written and read back before the job continues. If it fails, the review stops and nothing is written (test: "outside copy: if the second copy cannot be saved the review stops").
3. **Put-back (undo).** The write step restores the saved copy by itself if the module stores a wrong value or the link drops. A recovery job finishes stopped put-backs from the journal, and a stopped put-back needs the saved copy to be found (`copyMissing` flag). Undo is guarded so it cannot overwrite a value another tool changed (`ChangedByOther`).
4. **Corruption detection:** per-entry SHA-256, chain to the previous entry, payload hash, read-back on write, health check (`Vault.health`) showing damaged count, writable, free bytes and newest time.
5. **Atomic writes** for settings and rules (temp then rename); `fsync` for vault and journals.

### Gaps against what the owner asked for

| Question | Today |
|---|---|
| Automatic backup at every connect | **Not built.** Backups happen only when a write or clear is planned. Connect reads the VIN and module list but saves nothing. |
| Forced backup with no way to skip | Built for the write path (no skip control exists; assisted-job UI test says so). Not forced for anything else. |
| Encrypted at rest | **No.** Plain JSON, protected only by file mode 600 and the owner's disk encryption (FileVault state is not checked by the app; unverified on this machine). No code uses encryption. |
| Off-device copy | **None.** The mirror is on the same computer. If `~/Documents` is synced by iCloud Drive, the mirror (with full VINs) would leave the device; whether it is synced is unverified and not checked by the app. |
| Retention | None: nothing is ever pruned. Disk space grows without a limit; the health check only warns when free space is low. |
| Restore rehearsal | The write path rehearses on a twin (`lab/src/twin.ts`) before writing. There is no scheduled "restore the newest backup into a simulator and compare" drill. |
| Tamper resistance | Hash chain catches accidents and edits of one file. Someone who can write the folder and knows the format can rewrite the chain from a point (the store comment says the same). No external anchor. |
| Mirror verification later | `BackupMirror.holds` checks one payload on demand; no whole-folder verify and no reconciliation between vault and mirror. |
| Web backups | Simulated car only, 20 kept, FNV checksum. |

### Backup failure modes (review addition)

Each row says what happens today or, where marked, what is guessed. "Unverified" means not tested on a machine.

| Failure | Today |
|---|---|
| Vault disk full or read-only | Write fails, job stops with nothing sent (stated in code comments and tests). The health check warns on low space. |
| One vault file damaged | New saves are refused until handled ("nothing was changed on the car"). Reads of the rest still work. No repair tool. |
| Vault folder deleted or moved by hand | Chain is gone; the outside copy is then the only record. Nothing in the app notices a vanished folder except an empty list. Unverified. |
| Mirror folder missing, renamed or on an unplugged drive | `DiskStorage` creates the folder if absent (`mkdirSync recursive`), so a path on an unmounted volume could silently become a plain local folder. Not tested. Needs a check that the mirror path is the one the owner chose. |
| `~/Documents` synced by iCloud with "optimise storage" | Files may be evicted to the cloud and read back slowly or fail; full VINs leave the device. Unverified; not detected by the app. |
| Vault and mirror both on the same disk that dies | Both lost. No off-device copy exists (see gaps). |
| App reinstalled or renamed | The vault lives under the Electron `userData` folder, whose name follows the app name. A renamed build would look at an empty folder and "lose" history. Unverified. |
| Wrong clock | File names and `created` use the clock; order inside the vault uses a sequence number, so order survives. Dates in reports would be wrong. Unverified. |
| Power cut mid-write | Temp file plus rename, fsync, read-back: a torn write leaves the old state. A leftover temp file is possible. Unverified after an actual crash. |
| Backup read is wrong because the car was in a bad state (low voltage, module busy) | Two reads must match and hash back; a mismatch stops the job. A module that returns the same wrong thing twice would pass. Cannot be ruled out. |
| Saved copy is fine but restore fails on the car | The put-back path has run on simulators only. **No real-car restore has ever been run** (see `ceiling.ts` comment). A backup is unproven until a restore works on a real module. |
| Module software changed after the backup | A copy made on older software may not be valid to write back. The code does compare identity in places; whether restore refuses on a changed software version: unverified. |
| The owner empties `_to_delete` or the folder by mistake | App never deletes, but nothing stops a human. No off-device copy. |
| Plain files, no encryption | Anyone with the account or a stolen laptop without disk encryption reads full VINs and coding. |

### Recommended backup policy (proposal, not implemented)

1. **At every connect (read only):** after the VIN and module scan, read the identity blocks and each non-protected module's coding blocks that Pro can already read, and save one `connect-snapshot` per car. If its hash equals the previous snapshot for that car, record only a "seen again" line with time and mileage. Faults are never deduplicated away: any module with a fault gets a full record every scan. Airbag, ABS, steering and immobiliser modules: save identity and fault list only, no coding writes, ever. No new write capability is needed; this is reads.
2. **Before any write (already true, keep it):** verified vault copy, outside copy, checklist, armed link, ceiling. Make it a hard rule in the engine that a write step cannot start unless both copies exist for that exact module and block hash, checked again immediately before the write (the code checks `backup fresh` at one hour; tighten to the same job).
3. **Second path:** choose the mirror folder in settings, default outside iCloud-synced folders; warn if the path is under a cloud-synced folder. Keep the second copy on a different volume when one is available (external drive).
4. **Optional encrypted export:** a button that writes one archive of vault plus mirror, encrypted with a passphrase the owner types (scrypt, AES-256-GCM from Node `crypto`, no new package). The passphrase is never stored. For off-device storage only this encrypted file, never the plain folders.
5. **Retention:** never delete or move anything in the vault, the mirror or the history chain. Moving a vault file breaks its hash chain and the app would then treat it as damaged and refuse saves. Disk growth is small (history estimates are in the design note). If the owner wants a cap later, it is a deliberate "start a new segment" step with the old segment kept whole, never a silent prune. Connect snapshots that are identical to the previous one are stored as a short "seen again" line, which is the only space saving.
6. **Restore drill:** monthly prompt, and after every app update: run vault verify and mirror verify, then restore the newest backup of one module into the simulator twin and compare byte for byte. Show pass or fail and the date.
7. **Never upload:** coding blocks, raw frames, journals, fault snapshots, VIN, serial numbers, adapter addresses, mileage history. The only exports that may leave the device are the sanitised ones (VIN hashed, serials removed) and only by the owner's explicit action.

## 5. Privacy and data minimisation

| Data | Local only | May sync to an account | Never stored |
|---|---|---|---|
| Email, password hash | no | yes (Supabase, required for an account) | plain password |
| Chassis, model, year, fuel, tune | yes | yes (optional, owner registers) | |
| **VIN** | yes (garage, scans, vault, mirror, rules file name) | yes today, **only if the owner enters it when registering a car** | VIN to NHTSA from the site (site sends make, model, year only); CLI `--online` sends 10 of the 17 characters, opt-in, never the serial part |
| Scans, fault codes, freeze frames, readiness | yes (20 scans in browser; Pro snapshots on disk) | no | |
| Mileage (odometer), since-clear counters, fault history | yes, inside a browser scan; future history on the Mac | **no, never** (see rule below) | never written to the car |
| Coding backups, change records, journals | yes (Pro disk, mirror) | no | never uploaded; never in the account |
| Service log, documents, photos | yes (IndexedDB) | no | |
| Sensor logs | open tab or browser storage | no | |
| Session tokens | browser `localStorage` | n/a | not in exports |
| API keys, service role key, DB password | | | never in repo or page; publishable key only |
| Analytics, ads, cookies | | | none (privacy page; site uses browser storage, not cookies) |
| Pro desktop network use | | | none: no sign-in, `connect-src 'none'` |

Rule for any future sync (proposal, nothing built): an account may hold only what the `vehicles` table holds today, minus the raw VIN if the owner chooses. **No mileage, odometer reading, fault code, scan, marker or history record syncs to an account**, because mileage plus a car identity is personal data and a mileage trail is a tamper-evidence record we should not move off the owner's machine. Any sanitised export that includes mileage must say so on the confirm step.

## 5b. Where a stored fault could be hidden today (review finding)

The owner's rule is that a stored airbag or emissions fault is never hidden. What the code does:

- **Expert rules file** (`rules-<VIN>.json`, `pro-ui/src/expert/rules-rules.ts`): "hide" leaves a module, fault or identifier out of a view; "skip" stops a module or identifier being asked in the Expert window's own reads. The airbag module (0x01) and the emissions modules (0x12, 0x7DF, 0x7E0 to 0x7EF) cannot be named by any rule. **ABS, steering and every other module can be skipped or hidden.** A skipped ABS module is then never read by that window, so no fault of it is seen or stored.
- **"Mute in OpenDiag"** policy in [fault-handling.md](fault-handling.md) section 6 says emissions and safety faults "can be hidden locally only with limits". The Expert rules code is stricter (it refuses emissions and airbag outright). The two should say the same thing. Which one the product follows for the simple screens: unverified.
- **Browser scans** keep 20 and drop older ones (section 3b): a fault seen only in scan 21 ago is gone.

Required for history (carried into [car-history-and-logging.md](car-history-and-logging.md) section 1.10): history capture reads every answering module regardless of any hide, skip or mute rule, and stores what it got. Views may hide; the stored record may not. A module skipped by rule appears in history as "not read (owner skip rule)", never as "no faults".

## 6. Gaps and prioritised fixes

**P0 (before real-car use broadens)**
1. Decide the VIN rule. Today the account stores the full VIN in Supabase and the CLI can send 10 characters to NHTSA (opt-in). The owner's rule is "VIN never sent to third parties"; Supabase is a hosted third-party service, and the 10 characters go to a government site. Either the owner records that their own account host is not a third party (in [decisions.md](../plan/decisions.md)), or stop storing the raw VIN on the account. **A plain hash of the VIN is not a fix**: VINs are guessable, so a hash can be reversed by trying candidates (the history design says the same, section 1.4). If the account must recognise a car, use a random id the app makes, or a keyed hash whose key stays on the owner's Mac. Not checked: whether the CLI `--online` path or the privacy page wording matches the owner's rule exactly.
2. Check that the Documents mirror is not iCloud-synced on the owner's machine and warn in the app if it is. Mirror files hold the full VIN.
3. Stop dropping history: the 20-scan limit deletes older scans, odometer and fault history. Raise the limit or move scans to IndexedDB, and never drop the first scan per car.

**P1**
4. Connect-time read-only snapshot and per-car history (faults, mileage, identity, "last coded" from `coding-change`) in the Pro vault, with the dedupe rule above. The history lives in its own hash-chained folder as in [car-history-and-logging.md](car-history-and-logging.md) section 1.2, not as new vault kinds, so a damaged history never blocks a coding backup and the reverse.
5. Encrypted export of vault plus mirror with a typed passphrase; add a whole-folder verify for the mirror and a vault-versus-mirror reconcile.
6. Size warning and an owner-chosen "start a new segment" step, instead of pruning (see backup policy item 5).
7. Restore drill (monthly) with a stored pass or fail record.
8. Run `rls_check.sql` against the live project and record the date; add it to CI if a database is available there.

**P2**
9. A real-browser or screenshot UI test for site and Pro screens; confirm `pnpm typecheck` is in CI.
10. Multi-factor sign-in and an account action log; account deletion from the same page as Erase so one path removes both.
11. Fix stale docs: [architecture.md](../archive/design/architecture.md) still describes a Rust core; `docs/README.md` index lists few design docs.
12. Advanced sensor logging by sensor type (rate, trigger, min/max, thresholds) with local storage and CSV, using the existing `core/src/sensors.ts` decoder. Read only.
13. "Stubborn code" clearing is not flashing: it is the existing clear pipeline (snapshot, lock, armed link; permanent codes are not clearable). **Precision on "emissions never hidden":** the hard ceiling refuses the emissions-only clear group (0xFFFF33) but allows clearing "every stored code of one module" (0xFFFFFF), and the engine module is in the clear list (`ceiling.ts`, `clear.ts`). So a clear can erase stored emissions codes from the car's own memory and resets readiness. What is kept: the fault snapshot saved to the vault and the outside folder first, and the report. The history must therefore record every clear with the full pre-clear fault list. Whether the owner is happy with that reading of the rule is open question 1 in the review summary. Re-flashing a module (BMW FLM or any programming) is **out of scope by the hard limits** and stays so; the only supported route for a code that returns is to fix the cause and let the car's own tests clear it.
