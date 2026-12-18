// Vehicle table helpers. Pure, so tests can run them without a browser.

export interface Chassis {
  code: string;
  brand?: string;
  models: string[];
  years: { from: number; to?: number | null };
  engineFamilies: string[];
  transport: string;
  confidence: string;
}

export interface ModuleInfo {
  address: string;
  short: string;
  safety: string;
  confidence: string;
}

export function confidenceLabel(c: string): string {
  return c === "high" ? "High" : c === "medium" ? "Medium" : c === "low" ? "Low" : "Unknown";
}

export function linkLabel(t: string): string {
  return t === "enet-hsfz" ? "ENET (HSFZ)" : t === "doip" ? "DoIP" : "Not known";
}

export function yearsLabel(y: Chassis["years"]): string {
  return y.to == null ? `${y.from} on` : y.from === y.to ? String(y.from) : `${y.from} to ${y.to}`;
}

/** Case-insensitive match on code, models and engine families. Every word typed must match something. */
export function filterCars(cars: readonly Chassis[], query: string): Chassis[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...cars];
  return cars.filter((c) => {
    const hay = [c.code, ...c.models, ...c.engineFamilies, linkLabel(c.transport)].join(" ").toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** How many rows have each confidence level, always in the order low, medium, high. */
export function countConfidence(rows: readonly { confidence: string }[]): { low: number; medium: number; high: number } {
  const n = (k: string) => rows.filter((r) => r.confidence === k).length;
  return { low: n("low"), medium: n("medium"), high: n("high") };
}

/** "97 low, 27 medium" - levels with no rows are left out. */
export function confidenceSummary(rows: readonly { confidence: string }[]): string {
  const c = countConfidence(rows);
  return (["low", "medium", "high"] as const).filter((k) => c[k] > 0).map((k) => `${c[k]} ${k}`).join(", ");
}
