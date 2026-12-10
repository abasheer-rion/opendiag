# Working examples to surpass

Bookmarked projects and apps that already do parts of OpenDiag's job. We keep them in view until we beat each on honesty, safety and coverage. Checked 2026-12-10. Public sources only. Not legal advice.

Rules used for every row: take code or data only from MIT, Apache-2.0, BSD or CC0 sources, with the licence text and credit in `THIRD_PARTY_NOTICES.md` at the time of import. Never take anything from GPL, AGPL or unlicensed repos (ideas only, own words). Reject any data that comes from vendor tools or files (ISTA, EDIABAS, PSdZ, E-Sys, BimmerCode, leaked material), even when a permissive repo ships it. Share-alike data (CC BY-SA, OBDb) stays out of the main package.

Method: each repo was shallow-cloned into its own new empty directory, read only, nothing run. Clone directory (temporary, may be cleaned): `/var/folders/t4/1fpb9r7571qdx3blbjqk1z3h0000gn/T/tmp.dyXxnycxay/` with `Caruspex/repo`, `bmw-enet-diag/repo`, `bmwGxx/repo`, `evocode/repo`. Commits read are in the table.

## 1. Bookmarks

| Project | URL | Licence (checked) | What they do better than us today | What to take | Rejected, and why |
|---|---|---|---|---|---|
| Caruspex (clone commit 1e1605e) | https://github.com/SenseiIssei/Caruspex | MIT, LICENSE file read. Data is mixed: its own tables MIT, OBDb and Wikipedia-derived tables CC BY-SA 4.0 (stated in its `THIRD_PARTY_NOTICES.md`) | A "Tested with" table that lists what was really tried (one real car, one adapter test, everything else "not yet tested"). About 9,700 fault code texts. One-button health check with a 0 to 100 score. "What should I do now" page (stop now, workshop soon, can wait). Used-car check. Adapter check (genuine or clone). Sources page that names every dataset, its licence and what was not used. Legal review with a CI check on licences | The "tested with" idea. Fault code tables listed in section 2. The sources-page habit. Feature ideas in section 4 | `data/obdb/`, `data/pids/` (OBDb, CC BY-SA). `data/engines/`, `data/wmi/` (Wikipedia and Wikibooks, CC BY-SA). `data/ecus/*.csv` (addresses taken from OBDb, share-alike). `tools/dtc/generic.py` (1,379 hand-typed codes, no per-code source). Tuning simulator (`crates/caruspex-tune`), out of scope. Clear-codes and write paths. Its Rust code: different stack, read for ideas only |
| bmw-enet-diag (clone 4295cc1) | https://github.com/sembsa/bmw-enet-diag | MIT, LICENSE file read | Read-only by construction: one allowlist decides every byte sent, tested. BMW fault notes with a severity (workshop, watch, info). Guided engine check (idle, 2,500 rpm, result) that tells a vacuum leak from a dirty air-mass meter. Per-engine normal ranges. Own audit file listing its bugs | The allowlist idea (we have one, compare theirs). Fault notes in section 2. Engine check as a feature idea. The audit habit (their P1 list is a free test checklist for us: sockets that time out, VIN leaking through saved captures, NaN breaking JSON) | `research/engine_norms.json` and the figures built on it: sources are BMW training manuals mirrored on archive.org, so provenance is not clean. The 7 notes that cite forums or complaint sites. Their "clear it in Fault Scanner" advice text. The MCP server (we have our own read-only agent tools) |
| bmwGxx, "G-Diag" (clone de0fb23) | https://github.com/Unblonded/bmwGxx | MIT, but its LICENSE says parts come from Diogenes-ImGui and CaesarSuite (MIT) and J2534-Sharp (MIT). Material Icons font Apache-2.0 | G-series over a J2534 cable and ENET. Vehicle order (FA) reader. "Coding explainer" that turns pasted German parameter names into English. Coding backup and byte diff. Simulated car served over HSFZ. Module scan with part numbers and software list. One real car tested (2025 G20, OpenPort, macOS) | Ideas only: coding backup diff, FA text reader (we have our own), HSFZ simulator server, DID range scan (read-only). One lead to verify on our own F30: BMW engine DID `4D80` for oil temperature (tenths of a kelvin), which they found on one G20 | `GDiag/Translation/GermanGlossary.cs` and `BmwGlossary.cs`: the base glossary came from a Mercedes tool written for CBF data files, and the BMW part is vocabulary from E-Sys coding names, which are vendor data. `VehicleOrder.cs` option names: no source stated. Console that can write. Clear-code buttons. Nothing from this repo is imported |
| evocode (clone b30ac37) | https://github.com/FreZZZeR/evocode | Apache-2.0, full text read, NOTICE present | Honest status section that says what is proven and what is not. Dry run by default, VIN must match, back up first, revert is "write the backup". Unit tests against an emulator | The safety habits only, which our spec already has. Wording of its status section as a model | Everything else. `catalogs/cafd_00001ef6.full.json` and the catalog builder come from the owner's PSdZ data (BMW's own coding files). `recover-key` reproduces BMW's key derivation. FSC minting and the "root" flash path defeat vendor access control. All of it writes to the car. The Apache licence does not clean the data's origin |
| klartext | https://github.com/HadiCherkaoui/klartext | AGPL-3.0 (read from the GitHub API) | Not cloned. Ideas only | Nothing | Copyleft, cannot be mixed with an Apache project |
| EdiabasLib | https://github.com/uholeschak/ediabaslib | GPL-3.0 (GitHub API) | Not cloned. The reference open reader of BMW EDIABAS files | Protocol knowledge we already hold, in our own words | GPL. Also reads vendor files |
| universal-diagnostic-tool | https://github.com/AristarhUcolov/universal-diagnostic-tool | AGPL-3.0 (GitHub API) | Not cloned. Ideas only | Nothing | Copyleft |
| beemuu | https://github.com/ohgeeceee/beemuu | GPL-3.0 (GitHub API; the name in the request, "ohgeeeceee", does not exist; the real owner name has one "e" fewer after the "g") | Not cloned. Ideas only | Nothing | Copyleft |
| OBDex (not requested, bookmark) | https://github.com/foerbsnavi/OBDex | README says data CC0-1.0 and code MIT. The GitHub API shows no licence and the LICENSE path 404s, so the CC0 claim is **unconfirmed** until we read LICENSE-DATA | Per-code sources for 9,533 generic codes. Best public example of showing where each fault text came from | Evaluate later, clone and read `LICENSE-DATA` first | Do not import until the licence file is read |
| BimmerLink, BimmerCode, Carly, OBD Fusion, Torque Pro, Car Scanner | store pages, see `docs/research/deep2/competitor-feature-inventory.md` | Closed, paid | The apps people pay for. See section 4 | Feature ideas only, own words | No copying of text, icons or data |

## 2. What is safe to import

Only the rows below. Everything else in the four clones is not to be imported. Paths are inside the clone directory above. Each import must go in with its own commit, the licence text and credit in `THIRD_PARTY_NOTICES.md`, and our own fields (`source`, `confidence: low`, `reviewed: false`) as the existing fault data uses.

| # | Path | Licence | Provenance of the rows | Size | Notes before import |
|---|---|---|---|---|---|
| 1 | `Caruspex/repo/tools/dtc/extended.csv` | MIT, (c) 2026 SenseiIssei | Code numbers and meanings from OBDex (stated CC0) and NHTSA/GM documents. Texts are Caruspex's own phrases. Every row has a tier: `confirmed` (two sources agree, 2,058 rows) or `single` (one source, 5,978 rows). Stated in `tools/dtc/extended.py` and `docs/code-sources.md` | 8,036 generic codes (P 6,039, U 1,136, C 584, B 277) | Our schema needs one text per code: join the part and fault phrases in the order the file header explains. Map `single` to a visible "meaning from one source". The CC0 status of OBDex is unconfirmed here (see table above), so read OBDex `LICENSE-DATA` before import. Keep `docs/code-sources.md` as the cited provenance |
| 2 | `Caruspex/repo/tools/dtc/brand_codes.csv`, rows `TOYOTA` (91) and `MERCEDES` (120) only | MIT | Each row names the NHTSA bulletin number(s) it came from, last column. Facts only (code and part), wording is Caruspex's. 55 confirmed, 156 single | 211 rows | US-market bulletins, the file says so. Spot-check five rows against the NHTSA PDFs before import. Take no other family (BMW has 0 rows, which is why this does not help the F30) |
| 3 | `bmw-enet-diag/repo/data/known_codes.json`, the 184 entries whose every source is `static.nhtsa.gov` | MIT, (c) 2026 Sebastian Trześniewski | BMW 6-digit fault codes by control unit (engine 88, brakes 17, airbag 12, body 11, camera 10 and others), each with the NHTSA bulletin URL. Severity and notes are the author's own words | 184 entries (7 dropped: they cite a forum, a complaint site or a trade site) | Import only code, unit address, English title and the "what" sentence. **Do not import the `check` field**: 25 of the 184 tell the owner to clear the fault, and our product has no clear path. Write our own advice. Drop the Polish text. Unit names in this file credit another MIT project (`idrive7-apps`, `kit/runtime/ecus.js`), so list that in the notices too. The notes were never tried on a car. The BMW maker numbers are facts but the bulletins are BMW-written, so keep wording changes and keep the URL as the source |
| 4 | `Caruspex/repo/LICENSE`, `bmw-enet-diag/repo/LICENSE` | MIT | Licence text to copy into `THIRD_PARTY_NOTICES.md` | n/a | Required with rows 1 to 3 |

Checked and **not** safe (so nobody re-checks them): `data/ecus/*.csv` and `data/obdb/` (OBDb share-alike), `data/wmi/`, `data/engines/` (Wikipedia and Wikibooks share-alike), `tools/dtc/generic.py` (no per-code provenance), `bmw-enet-diag/repo/research/engine_norms.json`, all of `evocode/repo/catalogs/`, all of `bmwGxx/repo/GDiag/Translation/`, `bmwGxx/repo/GDiag/Bmw/VehicleOrder.cs` option names, every screenshot and icon.

Nothing was imported in this change. It adds this document and the README table. The import is a separate step so each file gets its own review.

## 3. Provenance check, short form

- **Caruspex** is the best documented. `docs/code-sources.md` lists every source, its terms, and what was rejected (GPL lists, forums, paid databases, BMW bulletins with no standard codes). Its weak spot is the 1,379 hand-written generic codes, which carry no tier.
- **bmw-enet-diag** cites a URL per entry. The sources are almost all NHTSA bulletins (government-published, maker-written). The author calls the notes "own words". No ISTA, EDIABAS or E-Sys data was found in the file (searched for those names).
- **bmwGxx** has no data files. Its live-data scalings are the public J1979 formulas. Its option and coding vocabularies have no stated source, so they are rejected.
- **evocode** is clean as code but its data is not: the author says the coordinates come from decrypting the owner's PSdZ data. Rejected.

## 4. What users love most, read-only first

Sources: store pages, reviews and forums read today, plus our own earlier files `docs/research/deep/obd-app-market-and-reviews.md`, `docs/research/deep2/user-jobs-and-demand.md` and `docs/research/deep2/competitor-feature-inventory.md`. Most evidence is app-store text and a few review sites. Reddit and Bimmerpost could not be read, so treat the ranking as directional.

### Ranked, read-only (we can do these)

| Rank | Feature | Who is loved for it | Evidence | Status for OpenDiag |
|---|---|---|---|---|
| 1 | Read faults from every module, not only the engine, in plain words | BimmerLink, Carly | Reviewers single out "all control units" against generic apps | Built (scan, dtc). Needs real-car proof and more BMW code texts (section 2, row 3) |
| 2 | Pre-purchase "used car check": mileage agrees between modules, faults cleared recently, readiness monitors | Carly, Caruspex | Tom's Guide and Car Magazine praise it. Used-car buyers are a big group | Parts exist (readiness, distance since clear). Needs a single report |
| 3 | Live data with a custom dashboard and log to file (CSV) | BimmerLink, Torque, OBD Fusion | All three cite it. Torque's depth is the benchmark | Live and logging exist. Needs saved layouts and a search box on the value list (a BimmerLink complaint) |
| 4 | "Can I keep driving?" traffic light and next step per fault | Caruspex, bmw-enet-diag | Their own headline feature, no review data | Short severity words per fault, no cost guesses |
| 5 | One-button health check with a score and reasons | Caruspex | Vendor claim | Compose from faults, readiness, voltage |
| 6 | Show the current state of a setting with an explanation, never change it | BimmerCode (explanations), bmwGxx (explainer) | Users like one-click clarity | Read-only inspect and diff exist. Plain-English names need our own wording per option |
| 7 | Save the car's setting snapshot and compare before and after any other tool's session | BimmerCode (backups), bmwGxx (diff) | BimmerCode's backups live on the phone and get lost, a known complaint | Backup, export and diff exist. Add easy export so nothing is lost |
| 8 | Adapter check: is this a good adapter, what will fail | Caruspex, OBD Fusion notes on clones | Clone problems explain many bad reviews | Doctor screen exists. Add timing and clone checks |
| 9 | Works with any adapter, no account, no subscription, offline | BimmerCode (one-time), against Carly (locked, yearly) | Carly's one-star share is about 40% on Trustpilot (our earlier note, medium confidence) | Our default |
| 10 | Demo car to try without a car | Caruspex, bmw-enet-diag, bmwGxx | Three of four clones ship one | Built |

### Loved but needs writes (we do not build these now)

Battery registration after a new battery (the loudest BMW single-job demand, 448k-view video in our earlier data), turning off auto start-stop, service and brake resets, exhaust flap and sound control, particulate filter regeneration, and hidden-feature coding (mirror fold, ambient light, full-screen CarPlay). Each changes the car, so each stays behind the write policy in `SAFETY.md` and the later phases. Read-only help for the same jobs: show the registered battery data, show whether start-stop is currently on, and say which tool does the write.

### Unique features worth copying (own wording, read-only)

1. A "what was really tested" table, front and centre (done: [docs/tested.md](../tested.md)).
2. A "what to do now" page: stop now, workshop soon, can wait.
3. A guided engine check: idle, then 2,500 rpm, then a plain verdict (vacuum leak or dirty air-mass meter). Uses standard OBD values only.
4. Honest source and confidence labels on every fault text, with a visible "meaning from one source".
5. A printable or shareable inspection report with the VIN removed by default.
6. Read-only proof in the open: a test that lists every request type the app can send.

## 5. Next steps

1. Rows 1 to 3 of section 2 are imported, less the lines our fault-text rules reject. See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
2. OBDex `LICENSE-DATA` was read and is CC0-1.0 (commit 9ba1ffa). Five Toyota and Mercedes rows were checked against their bulletins and matched.
3. Send real-car test reports so the README table can move off "not tested".
