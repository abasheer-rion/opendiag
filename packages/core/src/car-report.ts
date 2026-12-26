/**
 * The printable car report: one plain web page made from a finished whole-car scan. Pure text building, no Node imports, no clock,
 * so Pro, the web app and the tests all get the same page from the same scan.
 *
 * What it will not do: claim anything the scan did not read, hide a code (emissions codes included), fill in a mileage the car did
 * not give, say a car is fine to drive, or tell anyone how to change airbag, brake or immobiliser settings. It says plainly that it
 * is a read-only scan. The page has no script, no picture and no link, and its content policy forbids any request.
 */
import { faultKindOf, type FaultKind } from "./pro/history-view.ts";
import type { HistoryRecord, ScanBody } from "./pro/history-store.ts";

/** Worst first. The same words and the same order the History screen uses for a code's state. */
export const CAR_REPORT_ORDER: readonly FaultKind[] = ["active", "lamp", "intermittent", "pending", "stored", "unchecked", "listed"];

/** What each state says on paper. These words only describe the status the module gave. */
export const CAR_REPORT_WORDS: Record<FaultKind, string> = {
  active: "Failing now",
  lamp: "Warning lamp requested",
  intermittent: "Failed earlier, not failing when read",
  pending: "Pending, not confirmed",
  stored: "Stored",
  unchecked: "Not re-checked yet",
  listed: "Listed, status not conclusive",
};

export const MAX_REPORT_NOTES = 2000;

export interface CarReportFault {
  code: string;
  /** The meaning as our data or the module gave it. Empty when there is none: the report then says so. */
  text: string;
  /** The module's status byte. Absent when the list carries none (the engine's standard lists). */
  status?: number;
  /** The module's own availability mask, when it gave one. */
  availability?: number;
  /** When there is no status byte: which list the code came from. */
  list?: "stored" | "pending" | "permanent";
  /** An emissions code the car keeps until it passes its own tests. */
  permanent?: boolean;
}

export interface CarReportModule {
  address: number;
  name: string;
  answered: boolean;
  /** False: it answered but would not list its codes. That is not the same as no codes. */
  faultsRead: boolean;
  faults: CarReportFault[];
  /** Identifier texts exactly as the module gave them. A block it did not give is absent. */
  partNumber?: string;
  software?: string;
}

export interface CarReportInput {
  /** When the scan was made, ISO. */
  scanned: string;
  /** When this page is made, ISO. */
  made: string;
  /** A practice car: nothing on the page came from a real car. */
  practice: boolean;
  vin: string | null;
  /** What the owner calls the car, if known. */
  carName?: string;
  /** False: the scan did not finish, so some modules were not read. */
  complete: boolean;
  modules: CarReportModule[];
  /** Addresses that were meant to be read and were not. */
  notRead: { address: number; why: string }[];
  /** Null when the car gave none. */
  mileage: { km: number; source: string } | null;
  /** Why there is none, in the scan's own words. */
  mileageWhy?: string;
  /** Typed by the owner. Never read from the car. */
  notes?: string;
}

export interface CarReportRow {
  address: number;
  module: string;
  code: string;
  text: string;
  kind: FaultKind;
  word: string;
  permanent: boolean;
  statusHex?: string;
}

export interface CarReport {
  input: CarReportInput;
  /** Every code of every module, worst first, then by module address, then by code. Nothing is left out. */
  rows: CarReportRow[];
  /** Modules that answered. */
  found: CarReportModule[];
  /** Modules that were tried and gave nothing, and modules the scan could not reach. */
  missing: { address: number; name?: string; why: string }[];
  /** Modules that answered and would not list their codes. */
  unreadable: CarReportModule[];
}

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");

function kindOf(f: CarReportFault): FaultKind {
  if (typeof f.status === "number") return faultKindOf(f.status, f.availability);
  // No status byte: the list itself is all we know. A stored list entry is "stored", a pending one is "pending".
  return f.list === "pending" ? "pending" : f.list === "permanent" ? "stored" : f.list === "stored" ? "stored" : "listed";
}

/** The worst-first order. Exported so the tests and the screens can check the same function. */
export function rankFaults(rows: readonly CarReportRow[]): CarReportRow[] {
  return [...rows].sort((a, b) => CAR_REPORT_ORDER.indexOf(a.kind) - CAR_REPORT_ORDER.indexOf(b.kind) || a.address - b.address || a.code.localeCompare(b.code));
}

export function buildCarReport(input: CarReportInput): CarReport {
  const rows: CarReportRow[] = [];
  for (const m of input.modules) {
    if (!m.answered || !m.faultsRead) continue;
    for (const f of m.faults) {
      const kind = kindOf(f);
      rows.push({
        address: m.address,
        module: m.name,
        code: f.code,
        text: f.text,
        kind,
        word: CAR_REPORT_WORDS[kind],
        permanent: f.permanent === true || f.list === "permanent",
        ...(typeof f.status === "number" ? { statusHex: `0x${hex2(f.status & 0xff)}` } : {}),
      });
    }
  }
  return {
    input,
    rows: rankFaults(rows),
    found: input.modules.filter((m) => m.answered),
    missing: [
      ...input.modules.filter((m) => !m.answered).map((m) => ({ address: m.address, name: m.name, why: "did not answer" })),
      ...input.notRead.map((n) => ({ address: n.address, why: n.why })),
    ],
    unreadable: input.modules.filter((m) => m.answered && !m.faultsRead),
  };
}

/* ------------------------------------------------------------------ from a Pro history scan */

/** A saved Pro scan as the input. The scan's own time, mileage and source are used as they were filed. Nothing is added. */
export function carReportFromScan(rec: HistoryRecord<ScanBody>, o: { made: string; notes?: string; carName?: string }): CarReportInput {
  const b = rec.body;
  const od = b.odometer;
  const read = od.status === "read" && typeof od.km === "number" && Number.isFinite(od.km);
  return {
    scanned: rec.t,
    made: o.made,
    practice: rec.mode !== "real-car",
    vin: rec.vin || null,
    ...(o.carName ? { carName: o.carName } : {}),
    complete: b.complete,
    modules: b.modules.map((m) => ({
      address: m.address,
      name: m.name,
      answered: m.answered,
      // A module that answered gave its list (an empty list is an answer). The scan records an unanswered module as not answered.
      faultsRead: m.answered,
      faults: m.faults.map((f) => ({ code: f.code, text: f.text, status: f.status, ...(m.availability !== undefined ? { availability: m.availability } : {}), permanent: f.permanent })),
      ...(m.ident.F187 ? { partNumber: m.ident.F187 } : {}),
      ...(m.ident.F189 ? { software: m.ident.F189 } : {}),
    })),
    notRead: b.notRead,
    mileage: read ? { km: od.km as number, source: od.source ?? `module ${hex2(od.module ?? 0)}, source not recorded` } : null,
    ...(!read && od.why ? { mileageWhy: od.why } : {}),
    ...(o.notes ? { notes: o.notes } : {}),
  };
}

/* ------------------------------------------------------------------ the page */

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Control characters out, length capped. Owner notes are shown as plain text only. */
export function cleanNotes(s: string | undefined): string {
  // eslint-disable-next-line no-control-regex
  return (s ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(/\r\n?/g, "\n").trim().slice(0, MAX_REPORT_NOTES);
}

const when = (iso: string): string => (Number.isNaN(Date.parse(iso)) ? iso : `${iso.slice(0, 16).replace("T", " ")} UTC`);
const kmText = (n: number): string => `${n.toLocaleString("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;

const CSS = `
:root{color-scheme:light;--ink:#14181f;--soft:#4a5260;--line:#c9ced6;--tint:#f2f4f7}
*{box-sizing:border-box}
body{margin:0;font:11pt/1.45 system-ui,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif;color:var(--ink);background:#fff}
main{max-width:46rem;margin:0 auto;padding:1.5rem}
section{padding-bottom:1.5rem}
h1{font-size:1.7rem;margin:0 0 .25rem}
h2{font-size:1.2rem;margin:0 0 .75rem;border-bottom:1px solid var(--line);padding-bottom:.35rem}
p{margin:.4rem 0}
.soft{color:var(--soft)}
.box{border:1px solid var(--line);background:var(--tint);border-radius:.5rem;padding:.6rem .8rem;margin:.75rem 0}
table{width:100%;border-collapse:collapse;margin:.5rem 0}
th,td{text-align:left;vertical-align:top;border-bottom:1px solid var(--line);padding:.35rem .5rem .35rem 0}
th{font-size:.85rem;color:var(--soft);font-weight:600}
dl{display:grid;grid-template-columns:11rem 1fr;gap:.3rem 1rem;margin:.5rem 0}
dt{color:var(--soft)}
dd{margin:0}
.code{font-family:ui-monospace,Menlo,Consolas,monospace;white-space:nowrap}
.notes{white-space:pre-wrap;border:1px solid var(--line);border-radius:.5rem;padding:.6rem .8rem;min-height:5rem}
footer{border-top:1px solid var(--line);padding-top:.75rem;color:var(--soft);font-size:.9rem}
@page{size:A4;margin:16mm}
@media print{
main{max-width:none;padding:0}
section{break-after:page;page-break-after:always;padding-bottom:0}
section:last-of-type{break-after:auto;page-break-after:auto}
tr,.box{break-inside:avoid;page-break-inside:avoid}
thead{display:table-header-group}
}
`;

/** One plain page. Prints to PDF from any browser: Print, then Save as PDF. */
export function carReportHtml(r: CarReport): string {
  const i = r.input;
  const name = i.carName ? esc(i.carName) : "Not given";
  const vin = i.vin ? `<span class="code">${esc(i.vin)}</span>` : "Not read";
  const total = r.rows.length;
  const mileage = i.mileage
    ? `${esc(kmText(i.mileage.km))}<br><span class="soft">As the car reported it. Source: ${esc(i.mileage.source)}.</span>`
    : `Not reported by this car.${i.mileageWhy ? `<br><span class="soft">${esc(i.mileageWhy)}</span>` : ""}`;
  const practice = i.practice ? `<div class="box"><strong>Practice car.</strong> Nothing on this page was read from a real car.</div>` : "";
  const partial = i.complete ? "" : `<div class="box"><strong>This scan did not finish.</strong> Some modules were not read. A module that was not read is listed as not read, never as having no codes.</div>`;

  const moduleRows = r.found
    .map((m) => `<tr><td class="code">0x${hex2(m.address)}</td><td>${esc(m.name)}</td><td>${m.partNumber ? `<span class="code">${esc(m.partNumber)}</span>` : "Not given"}</td><td>${m.software ? `<span class="code">${esc(m.software)}</span>` : "Not given"}</td><td>${m.faultsRead ? `${m.faults.length} listed` : "Not read"}</td></tr>`)
    .join("");
  const missingRows = r.missing
    .map((m) => `<tr><td class="code">0x${hex2(m.address)}</td><td>${m.name ? esc(m.name) : "Unknown"}</td><td>Not read: ${esc(m.why)}</td></tr>`)
    .join("");
  const faultRows = r.rows
    .map((f) => `<tr><td class="code">${esc(f.code)}${f.permanent ? "<br><span class=\"soft\">Emissions, kept by the car</span>" : ""}</td><td>${esc(f.module)}<br><span class="soft code">0x${hex2(f.address)}</span></td><td>${f.text ? esc(f.text) : "No description in our data"}</td><td>${esc(f.word)}${f.statusHex ? `<br><span class="soft code">status ${esc(f.statusHex)}</span>` : ""}</td></tr>`)
    .join("");
  const unreadable = r.unreadable.length
    ? `<div class="box"><strong>Modules that answered but would not list their codes:</strong> ${r.unreadable.map((m) => esc(m.name)).join(", ")}. Their codes are not on this page. That is not the same as no codes.</div>`
    : "";
  const notes = cleanNotes(i.notes);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OpenDiag car report</title>
<style>${CSS}</style>
</head>
<body>
<main>
<section>
<h1>OpenDiag car report</h1>
<p class="soft">A read-only scan. OpenDiag only asked the car's computers what they had stored. Nothing was changed, cleared or coded.</p>
${practice}${partial}
<h2>The car</h2>
<dl>
<dt>Car</dt><dd>${name}</dd>
<dt>VIN</dt><dd>${vin}</dd>
<dt>Scanned</dt><dd>${esc(when(i.scanned))}</dd>
<dt>Report made</dt><dd>${esc(when(i.made))}</dd>
<dt>Mileage</dt><dd>${mileage}</dd>
<dt>Modules that answered</dt><dd>${r.found.length}</dd>
<dt>Codes listed</dt><dd>${total}</dd>
</dl>
</section>
<section>
<h2>Modules found</h2>
${r.found.length ? `<table><thead><tr><th>Address</th><th>Module</th><th>Part number</th><th>Software</th><th>Codes</th></tr></thead><tbody>${moduleRows}</tbody></table>` : "<p>No module answered.</p>"}
${r.missing.length ? `<h2>Not read</h2><table><thead><tr><th>Address</th><th>Module</th><th>What happened</th></tr></thead><tbody>${missingRows}</tbody></table>` : ""}
</section>
<section>
<h2>Fault codes, worst first</h2>
${unreadable}
${total ? `<p class="soft">Every code the modules listed is here, including emissions codes. A code in memory is not always failing now: the last column is what the module's own status said when it was read.</p><table><thead><tr><th>Code</th><th>Module</th><th>Description</th><th>State</th></tr></thead><tbody>${faultRows}</tbody></table>` : "<p>No codes were listed by the modules that were read.</p>"}
</section>
<section>
<h2>Notes</h2>
<p class="soft">Typed by the owner. Not read from the car.</p>
<div class="notes">${notes ? esc(notes) : ""}</div>
<footer>
<p>This report lists what the car's computers reported on the date shown. It is a record, not a diagnosis. A cleared code can return. Made by OpenDiag from a scan that only read.</p>
</footer>
</section>
</main>
</body>
</html>
`;
}

export const carReportFileName = (iso: string): string => `opendiag-car-report-${iso.slice(0, 10)}.html`;
