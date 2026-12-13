// Gather what the health report needs from whichever car the screens are talking to. Reads only.
import type { HealthReport, ReportModule } from "./core.ts";
import { plainError } from "./errors.ts";
import type { FaultRow, ModuleRow } from "./session.ts";
import type { DiagSource } from "./source.ts";

const trust = (f: FaultRow): string =>
  !f.info
    ? "no meaning in our data"
    : `${f.info.source === "caruspex" ? "imported text" : "our wording"}, ${f.info.confidence} confidence${f.info.reviewed ? "" : ", unchecked"}`;

export async function collectReport(s: DiagSource, mods: readonly ModuleRow[], at = new Date()): Promise<HealthReport> {
  const modules: ReportModule[] = [];
  for (const m of mods) {
    const row: ReportModule = { name: m.name, faults: [] };
    if (m.skipped) row.skipped = true;
    else if (m.faultsUnreadable) row.unreadable = true;
    else if (m.faultCount > 0) {
      try {
        row.faults = (await s.faults(m.address)).map((f) => ({ code: f.code, state: f.kind === "pending" ? ("pending" as const) : ("stored" as const), meaning: f.info?.meaning ?? "No description", trust: trust(f) }));
      } catch (e) {
        // A lost link must not turn into a report that looks complete.
        if (!/refused that read/.test(plainError(e))) throw e;
        row.unreadable = true;
      }
    }
    modules.push(row);
  }
  // Left out when they cannot be read: the report then says so or says less, never guesses.
  const vin = await s.readVin().catch(() => undefined);
  const facts = await s.vinFacts().catch(() => []);
  const r = s.sim ? await s.sim.readiness().catch(() => null) : null;
  return {
    at,
    source: s.kind === "enet" ? "car" : "simulator",
    vin,
    vehicle: facts.filter((f) => f.label === "Maker" || f.label === "Model year").map((f) => ({ label: f.label, value: f.value })),
    scope: s.scanned,
    modules,
    readiness: r && {
      lampOn: r.lampOn,
      storedFaultCount: r.storedFaultCount,
      monitors: r.monitors.map((x) => ({ name: x.name, done: x.state === "complete" })),
    },
  };
}

/** A file the browser or the Mac app saves where the person says. Nothing is sent anywhere. */
export const fileHref = (mime: string, text: string): string => `data:${mime};charset=utf-8,${encodeURIComponent(text)}`;
