// The Library's lists and searches. Pure, so tests run them without a browser.
import { linkLabel, yearsLabel, type Chassis } from "../../lib/cars.ts";
import type { Word } from "../coding/glossary.ts";

/** One row of the common-issues list. Built from our own data files and never edited by hand. */
export interface Issue {
  /** Unique: make, code and unit address. */
  id: string;
  /** "standard" rows are the same on every make. */
  make: "bmw" | "mercedes" | "toyota" | "standard";
  code: string;
  /** BMW only: the control unit the code belongs to. */
  address?: string;
  text: string;
  note?: string;
  /** Where the line came from, as a short plain label. */
  source: string;
  confidence: "low" | "medium" | "high";
  /** NHTSA bulletin numbers or web addresses the row rests on. */
  refs: string[];
}

export const MAKE_LABEL: Record<Issue["make"], string> = { bmw: "BMW", mercedes: "Mercedes-Benz", toyota: "Toyota", standard: "Standard codes" };
export const MAKE_OPTIONS = [["all", "All makes"], ["bmw", "BMW"], ["mercedes", "Mercedes-Benz"], ["toyota", "Toyota"], ["standard", "Standard codes"]] as const;
export type MakeFilter = (typeof MAKE_OPTIONS)[number][0];

/** The source names in our data files, said in plain words. Names of outside projects stay in THIRD_PARTY_NOTICES. */
export const SOURCE_LABEL: Record<string, string> = {
  "own-words": "Written by OpenDiag",
  caruspex: "Imported from an open-licence list",
  "bmw-enet-diag": "Imported from an open-licence list",
};
export const sourceLabel = (source: string): string => SOURCE_LABEL[source] ?? "Source not named";

export const CONFIDENCE_WORD = { low: "Low confidence", medium: "Medium confidence", high: "High confidence" } as const;

const words = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);

/** Every word typed must be found in the code, the text, the note or the make. A code can be typed with or without a dash. */
export function searchIssues(issues: readonly Issue[], query: string, make: MakeFilter = "all"): Issue[] {
  const w = words(query);
  const kept = issues.filter((i) => {
    if (make !== "all" && i.make !== make) return false;
    const hay = `${i.code} ${i.text} ${i.note ?? ""} ${MAKE_LABEL[i.make]}`.toLowerCase();
    return w.every((x) => hay.includes(x) || hay.includes(x.replace(/-/g, "")));
  });
  // An exact code first, then codes that start with what was typed.
  const rank = (i: Issue) => (w.length === 1 && i.code.toLowerCase() === w[0] ? 0 : w.length === 1 && i.code.toLowerCase().startsWith(w[0]!) ? 1 : 2);
  return w.length === 0 ? kept : kept.map((i, n) => [i, n] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([i]) => i);
}

export function bulletinLink(ref: string): { label: string; href?: string } {
  return /^https:\/\//.test(ref) ? { label: "NHTSA bulletin", href: ref } : { label: `NHTSA bulletin ${ref}` };
}

// ---- Cars ----

export interface CarRow extends Omit<Chassis, "years"> {
  brand: string;
  /** "2012 to 2019". */
  years: string;
  link: string;
  /** What OpenDiag does for this car, in plain words. */
  support: string;
  /** Coding page to open, if the car has any. */
  page?: string;
}

/** Chassis codes the coding pages were written for. Everything else reads only. */
const CODING_CAR = "F30";
const DEMO_CAR = "F80";

export function supportOf(code: string): { text: string; page?: string } {
  if (code === CODING_CAR) return { text: "Coding pages are written for this car. They run on a simulated car, not a real one.", page: "#lighting" };
  if (code === DEMO_CAR) return { text: "The demo car. Reading and coding run on a simulated car.", page: "#demo" };
  return { text: "Reading faults and live values over an adapter. No coding pages yet. Not tried on a real car." };
}

export function carRows(cars: readonly Chassis[]): CarRow[] {
  return cars.map((c) => {
    const s = supportOf(c.code);
    return { ...c, brand: c.brand ?? "BMW", years: yearsLabel(c.years), link: linkLabel(c.transport), support: s.text, ...(s.page ? { page: s.page } : {}) };
  });
}

/** Every word typed must match the code, a model, an engine family or the brand. */
export function searchCars(rows: readonly CarRow[], query: string, brand = "all"): CarRow[] {
  const w = words(query);
  return rows.filter((c) => {
    if (brand !== "all" && c.brand !== brand) return false;
    const hay = [c.code, c.brand, ...c.models, ...c.engineFamilies].join(" ").toLowerCase();
    return w.every((x) => hay.includes(x));
  });
}

export const brandsOf = (rows: readonly CarRow[]): string[] => [...new Set(rows.map((c) => c.brand))].sort();

// ---- Words ----

export const firstLetter = (title: string): string => {
  const l = title.trim().charAt(0).toUpperCase();
  return /[A-Z]/.test(l) ? l : "#";
};

export function searchWords(list: readonly Word[], query: string): Word[] {
  const w = words(query);
  return list.filter((x) => {
    const hay = `${x.title} ${x.text}`.toLowerCase();
    return w.every((y) => hay.includes(y));
  });
}

/** The words under their first letter, A to Z. Letters with no word are left out. */
export function byLetter(list: readonly Word[]): { letter: string; items: Word[] }[] {
  const groups = new Map<string, Word[]>();
  for (const x of list) {
    const l = firstLetter(x.title);
    groups.set(l, [...(groups.get(l) ?? []), x]);
  }
  return [...groups].map(([letter, items]) => ({ letter, items })).sort((a, b) => a.letter.localeCompare(b.letter));
}
