// What the Sources tab shows: where every name and layout in this app comes from, how sure we are, and under which
// licence. Plain TypeScript with no imports, so main builds the reply and the window and the tests read the same shape.
// Look only: the tab lists, it cannot load, change or switch off anything.

export type Confidence = "high" | "medium" | "low" | "none";

export interface PackRow {
  id: string;
  version: string;
  licence: string;
  /** Layouts here are made up for the simulator and never apply to a car. */
  simulatorOnly: boolean;
  options: number;
  /** The words for how far the feature has been checked: simulated, unverified, captured, bench-proven, car-proven. */
  confidence: string;
  module: string;
}

export interface Tally {
  name: string;
  count: number;
}

/** A data identifier one of our packs knows on one module. */
export interface PackDidRow {
  address: number;
  did: number;
  length: number;
  label: string;
  pack: string;
  confidence: string;
  simulatorOnly: boolean;
}

export interface SourcesReply {
  at: number;
  packs: PackRow[];
  /** Fault text lines by where they came from and by how sure we are of them. */
  dtcText: { entries: number; reviewed: number; bySource: Tally[]; byConfidence: Tally[] };
  /** Module names and what they do, by confidence and by the licences of the public sources they came from. */
  modules: { entries: number; byConfidence: Tally[]; licences: Tally[]; singleSource: number };
  /** Data identifiers we can name without a pack: the public identification list. */
  standardDids: number;
  packDids: PackDidRow[];
}

const OK_WORDS = new Set(["high", "captured", "bench-proven", "car-proven"]);
const WARN_WORDS = new Set(["medium", "low", "unverified"]);
/** Green for what a capture or a bench has checked, amber for what is a guess or thin, plain for the rest. Never red: a source is not a failure. */
export const confidenceTone = (c: string): "ok" | "warn" | "neutral" => (OK_WORDS.has(c) ? "ok" : WARN_WORDS.has(c) ? "warn" : "neutral");

/** Counts of a list by one key, most common first, ties by name. */
export function tally(xs: readonly string[]): Tally[] {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}
