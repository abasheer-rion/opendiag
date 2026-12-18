// Reads the issue rows from core's data files. Runs at build time and in tests, never in the browser.
import { readFileSync, readdirSync } from "node:fs";
import type { Issue } from "./library.ts";
import { systemOf } from "./systems.ts";

const MAKER = new URL("../../../../core/data/dtc-maker/", import.meta.url);
// The long imported list is left out: it is big, and most rows are one line with no note.
const STANDARD = ["body", "chassis", "network", "powertrain"];
const STANDARD_DIR = new URL("../../../../core/data/dtc/", import.meta.url);

interface MakerRow { make: Issue["make"]; code: string; address?: string; text: string; note?: string; source: string; ref?: string[]; confidence: Issue["confidence"] }
interface StandardRow { code: string; text: string; source: string; confidence: Issue["confidence"] }

const read = <T,>(dir: URL, name: string): T[] => JSON.parse(readFileSync(new URL(name, dir), "utf8")) as T[];

export function loadIssues(): Issue[] {
  const maker = readdirSync(MAKER).filter((n) => n.endsWith(".json")).sort().flatMap((n) => read<MakerRow>(MAKER, n));
  const standard = STANDARD.flatMap((n) => read<StandardRow>(STANDARD_DIR, `${n}.json`));
  const rows: Issue[] = [
    ...maker.map((r): Issue => ({
      id: `${r.make}-${r.address ?? "x"}-${r.code}`,
      make: r.make,
      code: r.code,
      ...(r.address ? { address: r.address } : {}),
      text: r.text,
      system: systemOf(r),
      ...(r.note ? { note: r.note } : {}),
      source: r.source,
      confidence: r.confidence,
      refs: r.ref ?? [],
    })),
    ...standard.map((r): Issue => ({ id: `standard-${r.code}`, make: "standard", code: r.code, text: r.text, system: systemOf({ make: "standard", code: r.code, text: r.text }), source: r.source, confidence: r.confidence, refs: [] })),
  ];
  // The same id twice would make two rows share a key on the page.
  const seen = new Set<string>();
  return rows.filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)));
}
