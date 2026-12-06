import { MODULE_FAMILIES, loadModules, lookupModule } from "../../core/src/index.ts";
import type { ModuleFamily, ModuleRow } from "../../core/src/index.ts";

export interface ModulesReport {
  data: unknown;
  text: string;
  ok: boolean;
}

const fail = (error: string): ModulesReport => ({ data: { error }, text: error, ok: false });

const line = (r: ModuleRow) =>
  `${r.address}  ${r.short.padEnd(16)} ${r.families.join("/").padEnd(4)} ${r.safety.padEnd(16)} ${r.confidence.padEnd(7)} ${r.function}`;

const detail = (r: ModuleRow) => [
  line(r),
  ...(r.notes ? [`      note: ${r.notes}`] : []),
  ...(r.single_source ? ["      single source"] : []),
  ...r.sources.map((s) => `      source: ${s.url}  (${s.licence})`),
];

/** `opendiag modules`: offline lookup, no adapter and no car. */
export function modulesReport(familyInput?: string, addressInput?: string): ModulesReport {
  let family: ModuleFamily | undefined;
  if (familyInput !== undefined) {
    family = MODULE_FAMILIES.find((f) => f === familyInput.toUpperCase());
    if (!family) return fail(`unknown family "${familyInput}". Use ${MODULE_FAMILIES.join(", ")}. There is no module table for MINI, U or I cars yet.`);
  }
  const rows = loadModules();
  const footer = "From public pages, not verified on a car by this project.";

  if (addressInput !== undefined) {
    const n = /^(0x[0-9a-f]{1,2}|[0-9]{1,3})$/i.test(addressInput) ? Number(addressInput) : -1;
    if (n < 0 || n > 0xff) return fail(`"${addressInput}" is not a module address. Use a form like 0x12.`);
    const r = lookupModule(n, family, rows);
    const text = r.known
      ? [...r.matches.flatMap(detail), footer].join("\n")
      : `${r.label}${family ? ` on ${family} series` : ""}: no sourced name for this address.`;
    return { data: r, text, ok: true };
  }

  const list = rows.filter((r) => !family || r.families.includes(family));
  return { data: list, text: [...list.map(line), footer].join("\n"), ok: true };
}
