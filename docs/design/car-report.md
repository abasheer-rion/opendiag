# Car report

Written 2026-12-26. A printable, read-only report of one finished whole-car scan, in OpenDiag Pro and the web app.

## What it is

One plain web page (`.html`) made from a scan the app already holds. Open it in any browser and print it, or choose Save as PDF. It has no script, no picture, no link and no font download, and its content policy (`default-src 'none'`) forbids every request. Each section starts a new printed page.

| Section | What is on it |
|---|---|
| The car | Car name if known, VIN, scan date and time, report date, mileage, count of modules and codes. A practice car or an unfinished scan is said at the top. |
| Modules found | Address, name, part number and software version exactly as the module gave them ("Not given" when a block was not read). Modules that did not answer, or were not reached, are listed under Not read with the reason. |
| Fault codes, worst first | Every code of every module that was read, with its state in words and the module's status byte. Emissions codes the car keeps are marked and never hidden. A module that answered but would not list its codes is named, not shown as "no codes". |
| Notes | Typed by the owner, up to 2000 characters, plain text only. Never read from the car. |

It says it is a read-only scan and ends with: "This report lists what the car's computers reported on the date shown. It is a record, not a diagnosis. A cleared code can return."

## What it does not do

- Claim anything the scan did not read. A missing VIN says "Not read". A car that gave no mileage says "Not reported by this car". There is no fallback to an earlier scan.
- Show a mileage without its source (the module and the standard value it came from).
- Say a car is fine to drive, promise a repair will last, or give advice about airbag, brake or immobiliser settings. Those codes are listed like any other and nothing more is said about them.
- Hide a code. Every code the modules listed is on the page.

## Order of codes

Worst first, by the module's own status byte, the same states the History screen uses: failing now, warning lamp requested, failed earlier and not failing when read, pending, stored, not re-checked yet, listed with no conclusive status. Ties go by module address, then by code. Lists that carry no status byte (the engine's standard stored, pending and permanent lists) rank as stored or pending by the list they came from.

## Where the code is

- `packages/core/src/car-report.ts`: the builder and the page. Pure text, no Node imports, no clock. Also turns a saved Pro scan into the report input.
- `packages/desktop/src/pro/history-session.ts` (`carReport`): picks the newest finished scan from this car's saved history, asks the owner where to save in the system dialog, writes the file (never replacing one) and reads it back. The history must pass its own check first. Channel `pro:history-report` (class file-dialog in `docs/safety/channels.json`): takes only the notes, sends no frame to the car.
- `packages/desktop/pro-ui/src/History.tsx`: the Car report panel.
- `packages/site/src/coder/report/car-report.ts`: turns a scan kept in the browser into the same input. The page is handed to the browser's download, never opened. Only a scan that finished offers a report.

## Tests

`packages/core/test/car-report.test.ts` (order, nothing invented, emissions and safety-system codes listed, no advice, no script or request, escaping, practice and partial scans), `packages/desktop/test/pro-history-report.test.ts` (the Pro path, dialog, refusal, no frame), `packages/site/test/printable-report.test.ts` (the web path).

## Not done

- Not tried on a real car or printed on real paper in this work. The print rules (`@page`, page breaks) are checked as text, not on a printer.
- No workshop name, job number, work done, before and after, or signature lines. The guide says to add those by hand or type them into the notes.
- The mileage is shown in kilometres only.
