// Rules for the airbag investigation page. Plain TypeScript with type imports only, so the window and the tests run the same code.
// Nothing here talks to the car.
import type { SrsCodeChange, SrsEvidence, SrsUrgency, SrsVerdict } from "../../../core/src/pro/srs.ts";

export type StepId = "read" | "understand" | "check" | "retest";
export const STEPS: readonly { id: StepId; label: string; hint: string }[] = Object.freeze([
  { id: "read", label: "Read", hint: "Ask the airbag module what it has stored" },
  { id: "understand", label: "Understand", hint: "What each code means for the airbag" },
  { id: "check", label: "Check", hint: "What to look at, in order" },
  { id: "retest", label: "Re-test", hint: "Read again and compare" },
]);

export const isStep = (v: unknown): v is StepId => STEPS.some((s) => s.id === v);

/** Status tones follow the repo rule: green is ok, yellow is warn, red is fail. */
export const urgencyTone = (u: SrsUrgency): "ok" | "warn" | "alert" => (u === "green" ? "ok" : u === "yellow" ? "warn" : "alert");
export const URGENCY_WORD: Record<SrsUrgency, string> = { green: "Nothing stored", yellow: "Stored, not failing now", red: "Treat the airbag as not working" };

export const verdictTone = (v: SrsVerdict): "ok" | "warn" | "alert" => (v === "gone" || v === "better" ? "ok" : v === "same" || v === "mixed" ? "warn" : "alert");

export const changeTone = (c: SrsCodeChange): "ok" | "warn" | "alert" => (c === "gone" || c === "better" ? "ok" : c === "still-stored" || c === "changed" ? "warn" : "alert");
export const CHANGE_WORD: Record<SrsCodeChange, string> = {
  gone: "No longer listed",
  better: "Better, still stored",
  "still-active": "Still failing",
  "still-stored": "Still stored",
  changed: "Status changed",
  worse: "Worse",
  "came-back": "Came back",
  new: "New",
};

export const EVIDENCE_WORD: Record<SrsEvidence | "unknown", string> = {
  "verified-public": "public source",
  "community-lore": "owner and garage lore",
  guess: "our guess",
  "product-rule": "our rule",
  unknown: "not known",
};

/* ----------------------------------------------------------------- the owner's checklist, kept per car on this computer */

const PREFIX = "opendiag.srs.checks.";
export const checklistKey = (vin: string): string => PREFIX + (/^[A-Z0-9]{5,17}$/i.test(vin.trim()) ? vin.trim().toUpperCase() : "unknown-car");

const ID = /^[a-z0-9-]{1,40}$/;

/** A list of ticked check ids from storage. Anything that is not a short list of plain ids is dropped, so a damaged value cannot break the page. */
export function parseChecklist(text: string | null | undefined): string[] {
  if (!text) return [];
  try {
    const v: unknown = JSON.parse(text);
    if (!Array.isArray(v)) return [];
    return [...new Set(v.filter((x): x is string => typeof x === "string" && ID.test(x)))].slice(0, 64);
  } catch {
    return [];
  }
}

export const withTick = (list: readonly string[], id: string, on: boolean): string[] => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id));

export interface StorageLike {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export function loadChecklist(s: StorageLike | undefined, vin: string): string[] {
  try {
    return parseChecklist(s?.getItem(checklistKey(vin)));
  } catch {
    return [];
  }
}

export function saveChecklist(s: StorageLike | undefined, vin: string, list: readonly string[]): void {
  try {
    s?.setItem(checklistKey(vin), JSON.stringify([...list]));
  } catch {
    // A full or blocked store only means the ticks are not kept. Nothing else depends on them.
  }
}

/* ----------------------------------------------------------------- words */

export function whenWord(iso: string): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "time not recorded";
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** A plain file name for the saved report. */
export const reportFileName = (vin: string, iso: string): string => `airbag-report-${/^[A-Z0-9]{5,17}$/i.test(vin) ? vin.toUpperCase() : "car"}-${iso.replace(/[^0-9]/g, "").slice(0, 12) || "now"}.txt`;
