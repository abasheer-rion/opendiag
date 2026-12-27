/** What app-smoke.ts accepts as a pass. Kept apart so a test can feed it bad answers without starting an app. */

/** `seen` is what the window handed back, `errors` is what it logged. An empty list means pass. */
export function smokeProblems(seen: unknown, errors: readonly string[]): string[] {
  const s = (seen ?? {}) as { text?: unknown; vehicle?: { vin?: unknown }; scan?: { complete?: unknown; modules?: unknown } };
  const out: string[] = [];
  if (typeof s.text !== "string" || !s.text.trim()) out.push("the page drew nothing");
  if (typeof s.vehicle?.vin !== "string" || !/^[A-HJ-NPR-Z0-9]{17}$/.test(s.vehicle.vin)) out.push("the demo car did not give a VIN");
  if (s.scan?.complete !== true || !Array.isArray(s.scan.modules) || s.scan.modules.length === 0) out.push("the demo car did not answer a scan");
  if (errors.length) out.push(`the window logged errors:\n  ${errors.join("\n  ")}`);
  return out;
}
