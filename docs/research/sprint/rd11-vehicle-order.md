# RD-11: BMW vehicle order (FA / VO) over ENET

Written 2026-12-05. Research only: nothing was sent to a car. Public sources only. Not legal advice.

## Short answer

- Public sources say what the vehicle order **is** and that the front-electronics module holds it on F cars. They do **not** give the read service, the identifier, or the text layout.
- So this sprint cannot ship an FA reader. It can ship a **plan to capture** the answer on the owner's car, read-only.
- Nothing below about identifiers or layout is verified. Where text says "recalled", it is general knowledge not backed by a page we opened.

## Questions

### 1. Which module holds it, and how is it read

| Claim | Source | Confidence |
|---|---|---|
| The FA ("Fahrzeugbestellung", also called VO) is stored in the car. It records model, VIN and option list as built. | [S1] [S2] | high |
| BMW keeps a copy on its own servers. Dealers can compare the two. | [S1] | medium (one hobby page) |
| F cars: the front electronics module (FEM) holds the FA. A swapped-in FEM lacks it, and the dealer tool reports "vehicle order cannot be read, import needed". | [S3] [S5] | medium-high (BMW bulletin text via a complaints site; a parts retailer agrees) |
| E cars: the FA is the successor of the older bit-coded ZCS scheme, replaced by plain text. Earlier E-series coding data lived in the instrument cluster. | [S4] | medium |
| G cars: which module is master (body domain controller, head unit or other) | none found | **unknown** |
| Service and identifier that return it over UDS/HSFZ | none found. A public gist lists only the standard identifiers F190 (VIN), F150, F18B, F18C and says nothing of FA. | **unknown** |
| A hobbyist page names two job numbers (0x3F1C, 0x3F1D) for FA in the vendor job language. That is not a UDS identifier, and the page derives from vendor job files. | [S6] | not used |

Candidate approach for the owner's car (to confirm, not assume): read-only identification of the FEM/BDC address from the module scan (see `rd10`), then try standard read-by-identifier (0x22) on identifiers captured from a **lawful** capture of the owner's own tool talking to the owner's own car. Do not guess identifiers by sweeping: an unknown identifier in a safety-relevant module is a risk with no upside.

### 2. Text layout

| Claim | Source | Confidence |
|---|---|---|
| The FA is a text list, not bit-coded. | [S4] | high |
| A leading date-like part is month and year. A forum user was told `#0904` means September 2004. The door-sticker date was October 2004, so it is a "built code", not the exact day. | [S4] [S7] | medium (one thread, E-series era) |
| Entries are called SALAPA: special equipment, country equipment, package equipment. An entry may be physical equipment, software for a unit, or a setting for a unit. Examples: 255 leather wheel, 258 run-flat tyres, 851 German language. | [S2] | high for the meaning, medium for the examples |
| The editing tool shows the FA as folders of elements to be kept in alphabetical order, and recalculates a checksum-like "FP" after edits. | [S8] | medium |
| Recalled, **unverified**: a type key near the start, a date criterion, then groups introduced by marker characters. `$` for SA codes, `E`-prefixed groups, `HO` and `Z` entries for other kinds of data. We found no public page defining these. | none | **unverified** |
| Which SA prefixes mean engine or market | none found. Public SA lists are mostly vendor-derived (see 4). | **unknown** |

### 3. Type key to chassis and engine

| Claim | Source | Confidence |
|---|---|---|
| A parts-catalogue site decodes the last seven VIN characters to chassis, engine, build date and "production code". | [S9] | medium |
| That the type key equals the chassis code, or how it is built | none found | **unknown** |
| Chassis code table (E/F/G years and models) | already in `packages/core/data/vehicles/bmw-chassis.json` | per rd10 |

Caveats: the type key is a four-character BMW internal code (recalled, unverified). One key maps to one body and engine combination, so a chassis lookup from it needs a table we do not have from a clean source. Do not invent one. Compare with the VIN-based chassis question in rd9.

### 4. Clean-room notes

- Do not use: E-Sys or ISTA data, `.prg`/`.sgbd` files or sites generated from them (an EDIABAS-docs mirror turned up in search and was **not opened**), Scribd "VO code lists" (unclear origin), GPL lists.
- OK as ideas: BMW training material on archive.org (BMW-made, but posted by third parties, so redistribution rights are unclear; we read none of its body text because the fetch returned only the outline). Use for orientation only and quote nothing.
- Our own wording only. If we ever add an SA code table, each row needs a public source we opened, in our own words, with a link.
- Output of an FA read contains the VIN. Treat it like the VIN in rd9: keep it local, no upload.
- A read-only read does not write or "activate" an FA. Never add write, import or recalculation of the FA to this project; a wrong FA can change how units are configured.

## Sources

| ID | URL | Type | Used for |
|---|---|---|---|
| S1 | https://antoniovazquezblanco.github.io/BMW-Hacking/general_info/vehicle_order | hobby wiki, no licence seen | what FA is, SALAPA, server copy |
| S2 | same page, equipment table | same | SALAPA meaning and examples |
| S3 | https://www.carcomplaints.com/BMW/328/2013/tsb/tsb-610413.shtml | BMW bulletin text on a complaints site | FEM swap loses the order |
| S4 | https://workshop-manuals.com/bmw/3_series_e46/m3_s54_coupe/8_si_diagnosis_encoding/10__coding_information/2_idc__bmw_displus_and_modic_iii_encoding_zcs_fa/ | repair-manual page (seen only as a search summary) | FA replaced ZCS, plain text, MMYY |
| S5 | search summary of a parts retailer's FEM cloning page | retailer | FEM holds FA, VIN, mileage |
| S6 | https://emdzej.github.io/ediabasx-docs-sgbd/ (seen in search results only) | derived from vendor files | **not opened, not used** |
| S7 | https://5series.net/forums/e60-discussion-2/fa-file-70162-printthread | forum | `#0904` example |
| S8 | https://www.scribd.com/document/478348003/E-Sys-VO-Coding-Guide | community guide (page body not readable to us) | edit workflow only, from search summary |
| S9 | https://www.fcpeuro.com/blog/bmw-chassis-codes-decoded | parts retailer | last seven VIN characters decoding |
| S10 | https://gist.github.com/brandonros/4aa6ae51d0f925671d034446947df555 | gist, no licence | list of standard identifiers only |

Several S rows rest on search-engine summaries, not on pages we read in full. The two hobby/archive pages we fetched (S1, training PDF) held nothing on layout or identifiers.

## Open questions to confirm on the owner's car

1. Chassis, year, and which module answers at the FEM/BDC address.
2. Does the car answer read-by-identifier for any FA-related identifier? Source of the identifier must be a lawful capture, not a sweep.
3. Is the reply plain text? Length, separators, character set.
4. Does the date part match the door sticker month?
5. Is a type key present, and does it agree with the VIN-derived chassis?
6. G cars: which module is master?
7. Does the answer need an extended session? (Default session first; stop on any refusal.)

## What the code does about this

- `opendiag order --text` decodes a text offline. Our reading (unverified): `#MMYY` date, `$CODE` options, a 17 character VIN, a chassis code, a four character type key before any marker. Anything else is kept as read.
- `opendiag order --adapter ... --target --did` sends one read (0x22) behind the read-only guard. Target must be 0x10 to 0x7F; the identifier is never defaulted outside the simulator.
- Codes get a name only from `bmw-sa-codes.json` (three rows, one source, low confidence).
- Chassis candidates come only from a chassis code in the text; confidence never above low. The type key is never mapped.

## Next step

Owner decides: run a read-only capture session on the owner's car (see `session-runbook.md`), or drop FA reading from the sprint.
