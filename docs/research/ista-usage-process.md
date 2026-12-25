# How people actually use ISTA, end to end

Research note, 2026-12-24. Docs only. Clean-room: every sentence is our own paraphrase of public pages. No ISTA, E-Sys or other BMW software or data was downloaded or installed. Public PDFs and web pages were read as text only; nothing was copied (no text, no screenshots), and no quotes are used. Companion notes: `bmw-ista-architecture.md`, `ista-fault-to-fix-path.md`, `ista-competitive-gaps.md`, `expert-navigation.md`.

Confidence tags on every claim:
- **[multi]** two or more independent sources agree.
- **[single]** one source only.
- **[guess]** our inference, not stated by any source we read.

"Independent" is weak here. Several sources are re-hosted copies of the same BMW manuals, and most how-to blogs are sold-cable vendors who paraphrase each other. Where that matters it is said.

## 1. What we could and could not read

### Read in full or in the relevant parts (text extracted and read)

| # | Source | Type | Provenance and licence note |
|---|---|---|---|
| S1 | BMW Group training module "ISTA" (05a), ISTA 2.x era, 2010 revision. https://archive.org/download/BMWTechnicalTrainingDocuments/ST050%20Technical%20Systems/05a_ISTA.pdf | Official training, step by step with screen names | BMW copyright, uploaded by a third party to archive.org. Read only, paraphrased. |
| S2 | BMW "ISTA User's Manual, Release 2.x", mirrored at https://carmod.ru/files/icom/istad_en.pdf | Official manual (table of contents and key chapters) | BMW copyright, unofficial mirror. Same content as S1 in more detail. |
| S3 | BMW "ISTA User Guide, ISTA version 4.05, March 2017". https://www.pdf-archive.com/2017/06/03/ista-usermanual-en-gb/ista-usermanual-en-gb.pdf | Official manual, the ISTA+ era layout | BMW copyright, unofficial mirror. The current official copy sits behind a BMW login and was not fetched. |
| S4 | BMW training "ISTA Programming" (05e). https://archive.org/download/BMWTechnicalTrainingDocuments/ST050%20Technical%20Systems/05e_ISTA-Programming.pdf | Official training | As S1. |
| S5 | BMW training "Understanding Diagnostics" (05c). https://archive.org/download/BMWTechnicalTrainingDocuments/ST050%20Technical%20Systems/05c_Understanding%20Diagnostics.pdf | Official training, the diagnostic mindset | As S1. |
| S6 | BMW training "Advanced Vehicle Diagnosis" (ST1102), 2013 revision. https://archive.org/download/BMWTechnicalTrainingDocuments/ST1102%20Advanced%20Vehicle%20Diagnosis/Advanced%20Vehicle%20Diagnosis.pdf | Official training, "Diagnosis with ISTA" chapter | As S1. |
| S7 | US safety regulator copy of BMW service bulletin SI B07 02 15, "ISTA 3.49 Information", June 2015. https://static.nhtsa.gov/odi/tsbs/2015/MC-10147446-9999.pdf | Government-hosted bulletin | Public record. |
| S8 | Vehicle Service Pros, "Stubborn BMW Faults", 2018. https://www.vehicleservicepros.com/tsbs/article/53091787/stubborn-bmw-faults-2018-12-03 | Trade press summarising a BMW bulletin | Public web page. |
| S9 | CarComplaints bulletin summary for 2013 BMW 320, front electronic module replacement. https://www.carcomplaints.com/BMW/320/2013/tsb/tsb-610413.shtml | Bulletin summary | Public web page. |
| S10 | US safety regulator copy of a MINI bulletin on component protection, June 2018. https://static.nhtsa.gov/odi/tsbs/2018/MC-10145312-9999.pdf | Government-hosted bulletin | Public record. |
| S11 | "Beginners Guide to ISTA+" community PDF, mirrored at https://www.obdexpress.co.uk/upload/pro/19070915627272401874.pdf | Enthusiast guide, 20 pages | **Provenance flag.** Its install chapter describes setting up unlicensed copies. We read only the diagnostics, identification and FAQ chapters and ignore the install chapter entirely. Do not link this from public copy. |
| S12 | bmwhelper.com diagnostics page. https://bmwhelper.com/diagnostics | Enthusiast/vendor blog | Public web page. Commercial. |
| S13 | Ocsaly, "BMW ISTA Explained". https://ocsaly.com/bmw-ista-guide/ | Vendor blog | Public web page. Commercial. |
| S14 | ProDiagTools, "How to connect an ENET cable to ISTA+". https://prodiagtools.com/blogs/software-guides/how-to-connect-enet-cable-to-ista-bmw-f-g-series | Cable-seller guide | Public web page. Commercial. |
| S15 | KDR Coding, "How to fix ISTA ENET connection errors". https://kdrcoding.com/how-to-fix-ista-enet-connection-errors-bmw/ | Coding-shop blog | Public web page. Commercial. |
| S16 | Bimerpro, "BMW Fehlerspeicher auslesen und loeschen mit ISTA+". https://bimerpro.de/blogs/bmw-diagnose-software-blog-ista-inpa-esys/bmw-fehlerspeicher-auslesen-loeschen-ista | Vendor blog (German) | Public web page. Commercial. |
| S17 | Bimmercore, "ISTA download and install guide, ISTA+ vs ISTA-D". https://bimmercore.com/bmw-ista-download-install-guide/ | Vendor blog | Public web page. Commercial. Its download advice is not used. |

### Seen only as search-result summaries (not opened, so weaker)

- Forum threads on Bimmerpost and Bimmerfest about slow identification, "VIN read but cannot connect", interface setting errors, VirtualBox network clashes, Windows 11 upgrade breakage and battery chargers. The sites refused automated page fetches (403, or a paywall for crawlers), so the points below marked "forum summary" rest on the search-engine summary of those threads. Examples: https://f30.bimmerpost.com/forums/showthread.php?t=1809461 , https://f30.bimmerpost.com/forums/showthread.php?t=1927696 , https://f30.bimmerpost.com/forums/showthread/2161544/readthethread-ista-4-39-20-read-the-vin-but-cannot-connect-to-the-car , https://f30.bimmerpost.com/forums/showthread/2073154/ista-enet-cable-car-found-but-nothing-happens , https://www.bimmerfest.com/threads/ista-veeeery-slow.1380597/ , https://www.bimmerfest.com/threads/ista-battery-charger.1422959/ , https://f30.bimmerpost.com/forums/showthread/2007973/ista-not-connecting-after-win11-upgrade-e-sys-works , https://f30.bimmerpost.com/forums/showthread.php?t=2056783 .
- YouTube walk-throughs: titles and a one-line description only. The page text returned no transcript and no chapter list, so **we could not verify anything from video content**. Titles seen: "Rheingold ISTA - BMW How to perform a basic diagnostic scan" (https://www.youtube.com/watch?v=T6irs2RTv2s), "How to Diagnose BMW using ISTA+" (https://www.youtube.com/watch?v=Q3UpIa-tadQ), "How to Diagnose Your BMW with ISTA+ (Dealership Software)" (https://www.youtube.com/watch?v=RCvFiVOp_bU), "How To Diagnose BMW Fault Error Codes Using ISTA+" (https://www.youtube.com/watch?v=mIDlCBDTfn4), "ISTA+ Fault Memory clearing on BMW F10" (https://www.youtube.com/watch?v=414aXvO0NRg). These are worth a human watching with a stopwatch (see section 7).
- Airbag-light guides from parts sellers and repair shops (go-parts, a marketplace guide, youcanic, fivestarairbags). Low quality, no verified ISTA paths. Used only for the one airbag-specific note in section 5.

### Not reachable

- The current official BMW ISTA user manual (login wall). Section 2 therefore leans on the 2.x and 4.05 manuals; newer ISTA+ builds (4.4x to 4.6x) may have moved menus. Naming of screens in the newest builds is **[guess]** unless a community source confirms it.
- Bimmerpost, Bimmerfest and Reddit page bodies.

## 2. The end-to-end flow

This is the reconstruction. "Shown" is the information the screen gives the user. Tags apply to the whole step unless a line says otherwise. Menu names are given in English as the manuals print them; the German terms are in brackets where a source gave them.

### Step 0. Prepare the car and the laptop

- Ignition on, engine off. Doors closed. Many modules stay silent with the ignition off. [multi: S1, S11, S12, S13, S14, S16]
- A battery support supply is recommended, not a trickle charger. For diagnosis it is "advised"; for programming it is mandatory. [multi: S4, S12, S13, S16, S17]
- Wired laptop link only. For F-series cars over ENET: Wi-Fi, VPN and proxies off, adapter set to a link-local address (169.254.x.x), antivirus exclusion for the ISTA folder. [multi on the 169.254 and "turn network software off" points: S12, S14, S15, forum summaries; the exact static address differs between guides, which is itself a finding]
- Decision: ENET (F, G, I series) or K+DCAN (E series) or ICOM (any, and the official route for programming). [multi: S11, S12, S13, S14, S16]

### Step 1. Start the application

- Start screen with a news list, then a one-time-per-day usage notice that must be acknowledged. [multi: S1, S3]
- Main areas, left to right in the older layout: Identification, Vehicle test, Activities, Service plan. The manual tells the user they normally work left to right. [single: S1; the 4.05 layout renamed some of these, S3]
- A header bar always shows the VIN and basic features once the car is identified. [multi: S1, S3]
- The workshop system works on "operations" (a job record). Up to three can run in parallel in the 4.05 manual. [single: S3]

### Step 2. Identify the vehicle (three or four routes)

The manuals list the routes; the enthusiast guide shows which one people use at home.

| Route | What the user does | Shown / result | Needs the car? |
|---|---|---|---|
| A. Read out vehicle data | Open the identification (later "Operations") area, choose "Read out vehicle data", pick the interface in the Connection Manager, press set up connection | Progress bar; VIN and further data are read from the car. Two buttons in 4.05: identify only, or "Complete identification" which also runs the vehicle test automatically | Yes |
| B. Enter VIN | Type only the last seven characters | Basic features are looked up on the server. Gives vehicle-specific documents without a cable | No (needs online data) |
| C. Basic features | Pick model series, body, engine, market, year and so on from lists that only offer compatible options | Needs at least one feature; manual warns that without the E-designation (and sometimes model year and month) the vehicle-specific searches cannot run | No |
| D. Reopen an existing operation | Choose from the operations list, filter by VIN, date or feature, status new / in progress / interrupted / terminated | Terminated jobs are hidden until a filter is set | Optional |

- The manual calls route A the most reliable. [multi: S1, S3; S11 agrees that it is what people use with a cable]
- If the VIN read from the car does not match an opened operation, a decision pop-up appears. [single: S1]
- When an ICOM shows the status "Firmware", it cannot be selected until its firmware is updated. The 2015 bulletin puts that update at roughly 30 to 45 seconds plus a restart of the box. [multi: S3, S7, S11]
- After identification the screen switches to "Operation details": basic features, any open technical actions or campaigns for the VIN, and the customer complaint. Technical actions need an online link to BMW. [single: S1]
- A "Vehicle details" tab shows the factory build equipment, with a warning that retrofits are not shown. This is the vehicle order (Fahrzeugauftrag, FA/VO) view in the manuals. [single: S1]

### Step 3. Vehicle test (Fahrzeugtest / Kurztest)

- Runs automatically after "Complete identification" or from the "Perform vehicle test" button. Control units are identified one by one and each fault memory is read. [multi: S1, S3, S11, S16]
- Shown: the **control unit tree**. It draws every control unit that could exist in the car, grouped by bus. Grey is not installed, then green responding, yellow not responding. An alternative **control unit list** has status, short name and full name. [multi: S1, S3, S11; colour meanings single: S1 and S8 agree on "yellow = not responding"]
- The tree animates in real time while it fills in. [multi: S1, S3]
- Typical duration: "several minutes" depending on the car. [single numbers: S12 gives 5 to 15 minutes; S16 says several minutes; forum summary has F30 owners reporting 2 to 5 minutes for identification and 5 to 10 minutes each for a full read and for test plan calculation]
- Decision point: if only one or two modules answer, suspect the gateway or the link, not the whole car. [single: S12; **[guess]** it generalises well]
- The vehicle test can be re-run any time, for example after a repair. [multi: S1, S3]

### Step 4. Fault memory (Fehlerspeicher)

- Reached from the tree by "Display fault memory". [multi]
- A test plan can only be calculated after this screen exists. [multi: S1, S3, S11]
- Columns: code (hex), description, then in later versions mileage when last stored and a category. [S1 for code and description; S6 for mileage and category]
- Detail view per entry: control unit, code and location, fault status and "ambient conditions" (freeze-frame style data) when stored. Only the first and the last data block are shown if there are several. [single: S1, S6 on the fields]
- Filters (S6, single): by mileage axis and by fault class (for example under-voltage, over-voltage, information). Hiding a class hides it from the list **and from test plan calculation**, but it stays in the car. Classes marked "information" are notes that a function was deliberately limited, not faults to chase.
- Training tells the user to judge each entry on three things before touching parts: is it current or past, when was it last seen, how often. Replacing a part on a stored code alone is called unjustified unless the details tie it to the complaint. [single: S6; matches the general line in S5]
- Decision point: **save the report before clearing anything.** [multi: S11, S12, S13, S16]

### Step 5. Narrow it down: fault patterns (optional but important)

- A second tab lets the user pick a symptom from a layered tree, general to specific, such as "customer says the light is on". The picks are added to the stored faults when the plan is calculated. [single: S1; S6 mentions it as "known fault patterns"]
- Training says to pick symptoms even when the fault memory is not empty, and to be precise, otherwise the plan lists too many suggestions. [single: S1]
- Non-electrical complaints (noise, leaks, mechanical) have their own entry via the function structure. [single: S6]

### Step 6. Calculate the test plan (Prüfplan)

- Button on the fault memory or fault pattern screen. [multi]
- Shown: a table of suspected components and functions in a coloured band, with the procedures and documents under each. Columns: a note flag, type, title, status circle, priority. Priority 1 is the strongest suspect. [single: S1; S3 and S11 confirm the idea, less detail]
- Types seen: procedure (ABL, the guided test module), repair instruction (REP), wiring diagram (SSP), connector view (STA), pin assignment (PIB), installation location (EBO), function description (FUB), tightening torque (AZD), technical data (TED), fault elimination (FEB), special tools (SWS), operating fluids (SBS), software information (SPI). [multi: S1, S3, S11]
- Status circles: empty not started, green done or opened, yellow minimised and running in background, black cancelled. Only one procedure may run at a time. [single: S1]
- "Display symptoms" shows which stored fault or symptom caused each suspect. [single: S1]
- Training says priority is a recommendation, not an order. If the customer's story points elsewhere, start there. [multi: S6, S11, S3]

### Step 7. Run the guided procedure (ABL)

- Open a procedure, work it to the end. The screens are of a few kinds: a message the user acknowledges, a question with a few choices (often yes/no), a value entry when no meter is attached, instructions to measure something, steps that talk to the car, and an end screen. [single: S1; S6 adds the "feedback dialogue" for procedures where the user chooses the test]
- Measurements come from a dealer meter (IMIB) or are read by hand and typed in as a "substitute value". [single: S1]
- Training says never skip steps and never assume a result. Procedures must be finished to the end screen or their findings are not stored in the report. [multi: S5, S6]
- Inside a procedure faults are normally **not re-read** from the car. The plan keeps using the memory from the last vehicle test until a new test or a control-unit test is done. [single: S6; important trap]
- Procedures can suggest a part, a service function or programming, and end with a "continue in test plan" prompt. New suggestions are added to the plan as you go. [multi: S1, S6]
- Line-check wording is standardised ("check line and plug", "check supply", "check ground", "short to B+", "short to ground"), with the meaning given in a table. [single: S6]

### Step 8. Control unit functions (the "expert" side door)

Available from a control unit in the tree or list after one vehicle test. Three tabs. [multi: S1, S3, S6]

1. Identification: name, status (responding or not), read-out data, and a "control unit test" button that reads that one module again.
2. Diagnostic query: list of sensors and values, live. Multiple selection allowed.
3. Component activation: list of actuators, run one at a time. Contains a "delete fault memory" function for that module in the newer build. [single: S6]

- Training stresses these functions do not replace procedures: no setpoints, no guidance. [single: S6]
- After deleting one module's memory, run the control unit test to refresh the stored list. [single: S6]
- Decision point: guided procedure or free poking. Training favours the first; the tabs are for confirming something specific.

### Step 9. Information search, documents, service functions, repair and wiring

- Information search (needs an identified vehicle): by product structure, by function structure, by components and signals, or by text. Text search ignores case, joins words with AND, needs two or more characters, searches titles or contents or document numbers, and cannot find wiring diagram component codes inside the document, only in titles. [single: S1]
- Results land in a hit list with type, title and status circle. [single: S1]
- Service functions area: vehicle-specific jobs such as battery registration, brake service mode, steering angle reset. In 4.05 it is reached through the vehicle management area. Some are also offered at the end of a test procedure or after programming. [multi on existence: S1, S3, S4, S12, S13; menu path single: S3 plus a search summary; **[guess]** exact path in newest build]
- Repair instructions (REP): opened from the test plan or hit list. Text with pictures and links. [multi: S1, S3, S5]
- Wiring diagrams: a viewer with clickable hotspots to connector views, pin assignment and installation location, a zoom with a small overview window, and a split view for several documents at once. A button lists every diagram that contains the selected part. [single: S1]
- A history list works like a browser back button across all opened documents. [single: S1]

### Step 10. Fix, then programming or coding if the repair needs it

- The 4.05 manual groups programming under "Vehicle management": software update (comfort = follow the proposed plan, advanced = add or change items, additional software = maps), control unit replacement (before and after), and vehicle modification (retrofit, conversion, conversion coding only, removal, immediate actions). F, G and I series only; E series still needs the older ISTA/P. [multi: S3, S11; S4 for the older split]
- A vehicle test must have been run via "Complete identification" first. [multi: S3, S11]
- A **measures plan** is generated: green control units need nothing, yellow or red do, with letters for program, code, initialise, replace, mount and unmount. The user can add actions but not remove them. [single: S4; S3 confirms the plan and final report]
- Reading the car for this step includes the vehicle order and a consistency check of required against actual (the manual lists the central gateway and the orders-holding module among the ones checked). If a replacement module has no vehicle order, the tool asks for an import. [multi: S4, S9; S4 has the import wizard in detail]
- Programming prerequisites listed by training: engine off, selector in park or neutral, parking brake on, loads off, charger in "external supply" mode, **system voltage not below 13 V** throughout, do not plug or unplug the charger, keep the network and interface link alive, do nothing in the car unless told. [single: S4 for the numbers; S11 and S13 agree on "proper supply, not a trickle charger"; S11 says 70 A for stand-alone use, **[single, unverified]**]
- After programming: an automatic "subsequent evaluation" runs, then a final report lists follow-up service functions (initialisations, calibrations) to be done from the vehicle test. Training says to leave the car asleep for 5 minutes (newer electrics) or 16 minutes (old bus cars) afterwards so all modules reach rest. [single: S4]
- Some parts are paired to the car (head units, body domain module). Swapping them between cars locks features until the vendor issues new enabling codes through a support case and an ISTA function. [single: S10]
- Enabling codes can be imported from a file for functions such as a paid feature. [single: S4]

### Step 11. Clear faults and prove the fix

- Training order: finish the plans, then delete the fault memory, then re-test the vehicle, then test drive, then look for returning faults. [multi: S1, S3, S5, S6]
- Two ways to clear: a "quick delete" on the fault memory screen that clears and re-reads every module, and the module-level delete under component activation. [single: S1, S6]
- Known quirk: after a quick delete, leftover "no communication" entries for yellow modules may remain. Workaround: open the control unit functions of each yellow module, run the control unit test, and the entry clears when the module answers. [single: S8, a trade-press summary of a BMW bulletin]
- Delete only after the cause is fixed. If a fault returns after clear, it is real. [multi: S11, S12, S13, S16]
- Some enthusiast guides add: switch ignition off briefly, back on, read again. [single: S16]

### Step 12. Close the job and the paperwork

- Closing a job asks to terminate or interrupt it. The status goes into the operations list; a terminated job can be reopened or copied. [single: S1, S3]
- An operations report is built continuously: dealer, vehicle, complaint, first vehicle test with fault memory, plan start and end, documents opened, procedure steps with inputs, last vehicle test and fault memory. It can be printed. [single: S1]
- A background "diagnosis feedback" report goes to BMW when a job ends (workshop installs). Whether the independent/owner build does the same is **[guess]**.
- Users can send feedback on a wrong or broken test module from inside ISTA. [single: S6]

### Flow as one line, with the branch points

identify (A / B / C / D) -> vehicle test -> fault memory -> **branch: pick symptoms or not** -> calculate plan -> **branch: follow plan order or complaint order** -> procedure steps (measure, question, activate) -> **branch: part, service function, or programming** -> repair info and wiring as needed -> programming measures plan if needed -> delete faults -> re-test -> close job.

## 3. Timings and numbers that sources gave

| Item | Figure | Source | Confidence |
|---|---|---|---|
| ICOM firmware update | about 30 to 45 s, then restart | S7 | single |
| Whole-car read | "several minutes"; 5 to 15 min | S16; S12 | single each |
| Identification on ENET | 2 to 4 min accepted as normal; 5 to 10 min seen on slow builds | forum summaries | forum summary only |
| Test plan calculation | 5 to 10 min reported on one slow install | forum summary | single |
| Battery for programming | at least 13 V, held for the whole session | S4 | single |
| Battery for diagnosis | 12.5 V or above advised; other guides cite 11.5 to 12.6 V and 13.2 V | S12, others | conflicting |
| Car rest after programming | 5 min (newer electrics), 16 min (old bus) | S4 | single |
| Battery registration job | 5 to 10 min, then 20 to 30 km drive to adapt | S12 | single |
| Training update download on a dealer server | 2 to 3 hours (hybrid update note) | S4 | single, not relevant to us |

Nothing in the sources gave a measured time for the F30 airbag module read alone. **[guess]** it is part of the whole-car read, and a single-module re-read is a second or two.

## 4. Pain points real users report

Ordered by how often they came up. Tags show how many source kinds back them.

1. **Connection and identification fail or hang.** Wrong interface selected, wrong or missing static address, a leftover environment setting from an older diagnostic tool, a second network adapter, a virtual machine network, antivirus, VPN, a Windows upgrade. The classic symptom: the VIN is read, then identification sits for minutes and ends in an error asking for the VIN. [multi: S11, S14, S15, S16, forum summaries; the car is rarely the cause per S15]
2. **No feedback on why.** The screens say a vehicle could not be identified and point at "interface and PAD", which tells a normal user nothing. [forum summary, single]
3. **Slow.** Identification and test plan calculation each take minutes; newer builds were reported as roughly twice as slow, and fixes were antivirus exclusions and removing a second adapter. [forum summary; S12 gives the 5 to 15 min]
4. **Version drift.** A newer build needs newer low-level libraries; old builds do not know new cars or integration levels. [S17, forum summary; single each]
5. **Install and licence mess for non-dealers.** Large downloads, runtime libraries, database errors, blocked files, no official owner route. The official independent-workshop route is a time-limited licence through BMW's aftersales portal, with extra verification for key work. [S13, S17, S11; install detail ignored]
6. **Battery and voltage.** Long sessions on a weak battery set under-voltage faults in many modules and cause false "no communication". Chargers: some push the voltage too high for the tool to run, others are unsafe for programming. Conflicting thresholds between guides. [multi: S4, S12, S13, S16, forum summary; conflict noted]
7. **Clearing too early.** Users wipe the memory before saving it and lose when and where it started. Faults reappear because the part was never fixed. [multi: S12, S13, S16]
8. **Plan overload.** Test plans list many suspects; if no symptom was picked the list is longer and noisier than needed. Priority is only a hint. [S1, S6; single each, same origin]
9. **Stored faults unrelated to the complaint.** High-mileage cars carry old entries. The tool shows them all and the user must judge. [S6 single]
10. **Stale list inside procedures.** The fault list is not refreshed during a procedure, so a fixed fault still shows. [S6 single]
11. **Procedures must be finished.** Leaving early loses the findings in the report. [S5, S6 multi]
12. **Parallel confusion over names.** ISTA-D, ISTA+, ISTA-P, Rheingold, "dealer software" are used loosely; some guides still tell people to open the old programming tool. Wrong menu names between versions. [S11, S13, S17; multi]
13. **German strings.** Fault names and some steps come in German or in awkward machine translation. [guess; the sources are in English or German by choice, no direct complaint was read]
14. **ENET only works with the right cable.** The cable must raise a particular pin to wake the car's Ethernet port; cheap USB-to-Ethernet adapters are flaky. [S13, S14 multi]
15. **Nothing to see for the owner of a safety system.** Airbag modules are read like any other, but guides from repair sites say a stored crash entry cannot simply be erased, and that replacement modules and sensors must be coded to the car. [airbag guides: low-quality, **single and unverified**; the "replacement must be coded" part is consistent with S4 and S9]

## 5. Airbag-light specific notes (kept generic)

- **Reading it is just the normal path**: identify, vehicle test, fault memory, plan. The restraint control module appears in the control unit tree like any other. [multi: S1, S6; **[guess]** for the airbag module specifically, since no source gave the module name]
- Common causes named by repair sites: seat occupancy mat, belt buckle or pretensioner connector, clock spring, loose connectors under seats, weak 12 V battery. [single-quality sources; **unverified**, listed for the test-plan hint library only]
- After a deployment the module is treated as spent. [single, unverified]
- Our hard limits apply: read only, no clearing of this module's crash data, no coding. Showing the fault, its status and the plan steps is fine.

## 6. What is solid and what is not

Verified across more than one source:
- Order of the guided path: identify, vehicle test, fault memory, test plan, procedures, clear, re-test. (S1, S3, S5, S6, S11, S12, S16)
- Control unit tree with colour states, and the list view as the alternative. (S1, S3, S11)
- Fault memory must be shown before a plan is calculated. (S1, S3, S11)
- Plan priority is advice, not a script. (S3, S6, S11)
- ENET for F, G, I; K+DCAN for E; ICOM official. (S11 through S16)
- Save codes before clearing; clear only after the fix. (S5, S6, S12, S13, S16)
- Programming needs strong battery support; test the vehicle first. (S3, S4, S11, S13)
- Slow, flaky connection is the most common complaint. (S11, S14, S15, forum summaries)

Single source only:
- The exact detail of the fault detail view, the symptom tree behaviour, filters by mileage and class, the "faults not re-read inside procedures" trap, the quick delete leftover quirk, the 16 minute rest, the 13 V programming floor, most timings.

Guess or unconfirmed:
- Exact menu names in the newest ISTA+ builds (4.4x to 4.6x), and whether the newest build still has the left-to-right main menu.
- Whether the owner build sends job reports to BMW.
- Airbag-specific module names and procedure content.
- All video content.

## 7. Still to do, if someone has an hour

1. Watch the five YouTube titles in section 1 with a stopwatch and write down: how long the vehicle test takes on an ENET F-series, what the first three screens after identification look like, and where the viewer stops to explain. Record which new menu names appear. That closes the "newest build" gap.
2. Confirm on a real F30 that the restraint module appears in the tree, and what the first page of its fault detail shows. Our own tool can do this with a scan; this is the owner's first car test.
3. Ask one independent workshop for a view on the plan-overload and stale-list traps (items 8 and 10 in section 4).

## 8. Hooks for the design note (not the design itself)

These feed the companion design task and are kept short on purpose.

- Where people lose time or trust: connection, the wait with no explanation, the wall of suspects, clearing without saving, and the stale list. These are the best places to simplify. [guess on ranking; the list itself is from section 4]
- What users value and we should keep: the tree of modules by bus with colour status, the per-fault detail with when and how often, the plan with a priority and a reason, the report that builds itself. [multi on the tree, single on the others]
- Where we can take a different path without breaking limits: read-only first, with the plan and the "why this suspect" shown from the fault itself; the journey as identify, pick module, pick function; a quick "who answered and who did not" view as the first thing after the scan.
- Hard limits stay: no flashing, no programming, no access bypass, emissions codes always shown, airbag/ABS/steering/immobiliser read-only, any write goes through the existing guards.

## 9. Licence and provenance summary

- BMW manuals and training modules (S1 to S6): BMW copyright. Read through third-party mirrors. Nothing copied. We cite page URLs for traceability only.
- Bulletins (S7 to S10): public record on a government site, or a trade-press summary. Nothing copied.
- Community and vendor pages (S11 to S17): commercial or hobby content. Nothing copied. S11 describes unlicensed installs in its install chapter; we do not rely on or repeat that part.
- No file from any of these was added to the repository. Working copies were kept in a temporary folder outside the repository.
