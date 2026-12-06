/**
 * Display names for one-byte (ENET/HSFZ) module addresses, from the sourced control-unit table.
 * Pure and browser-safe: the caller passes the rows in. Display only, it never gates anything.
 */
import { moduleLabel } from "./dtc-detail.ts";
import type { ModuleFamily, ModuleRow } from "./vehicles.ts";

export const MODULE_NAME_NOTE =
  "Module names are BMW E/F/G entries from public pages, not verified on a car. They do not apply to MINI, i or U cars. No label does not mean a module is safe.";

export interface ModuleCandidate {
  short: string;
  families: ModuleFamily[];
  lowConfidence: boolean;
  safetyCritical: boolean;
}

export interface ModuleName {
  address: string;
  /** Empty when the table has nothing for this address. */
  candidates: ModuleCandidate[];
  /** True if any candidate is safety-critical. */
  safetyCritical: boolean;
  label: string;
}

const ALL_FAMILIES = 3;

/**
 * Unknown stays the raw address. Without a family, a name that does not cover E, F and G says
 * which ones it is for, and every candidate is listed.
 */
export function describeModule(address: number, rows: readonly ModuleRow[], family?: ModuleFamily): ModuleName {
  const hex = moduleLabel(address);
  const byName = new Map<string, ModuleCandidate>();
  for (const r of rows) {
    if (r.address !== hex || (family && !r.families.includes(family))) continue;
    const c = byName.get(r.short) ?? { short: r.short, families: [], lowConfidence: false, safetyCritical: false };
    c.families = [...new Set([...c.families, ...(family ? [family] : r.families)])].sort();
    c.lowConfidence ||= r.confidence === "low";
    c.safetyCritical ||= r.safety === "safety-critical";
    byName.set(r.short, c);
  }
  const candidates = [...byName.values()];
  const critical = (c: ModuleCandidate) => (c.safetyCritical ? " [safety-critical]" : "");
  const only = candidates.length === 1 ? candidates[0] : undefined;
  let label = hex;
  if (only && (family || only.families.length === ALL_FAMILIES)) {
    label = `${only.short} (${hex}${only.lowConfidence ? ", low confidence" : ""})${critical(only)}`;
  } else if (candidates.length > 0) {
    const parts = candidates.map((c) => `${c.short} on ${c.families.join("/")}${c.lowConfidence ? " (low confidence)" : ""}${critical(c)}`);
    label = `${hex}: ${parts.join(", or ")}`;
  }
  return { address: hex, candidates, safetyCritical: candidates.some((c) => c.safetyCritical), label };
}
