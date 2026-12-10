import { writeFileSync } from "node:fs";
import { DiagClient, LinkError, NegativeResponse, TimeoutError, decodeVin, describeModule, loadModules, readReadiness, scanModules, scanPlan } from "../../core/src/index.ts";
import type { DiagTransport, HealthReport, ReportModule } from "../../core/src/index.ts";
import { collectDtcReport } from "./dtc-cmd.ts";
import type { DtcReport } from "./dtc-cmd.ts";

const ENGINE = 0x12;

export interface ReportTarget {
  /** "enet" adapters (and the simulator) have a module scan. Others are asked about one module. */
  scheme: "enet" | "other";
  kind: "obd" | "uds";
  target: number;
  simulated: boolean;
}

/** Never overwrites, and the file is private to the person. */
export function saveNewFile(path: string, text: string): void {
  writeFileSync(path, text, { flag: "wx", mode: 0o600 });
}

function isPending(d: DtcReport["faults"][number]["detail"]): boolean {
  const set = new Set(d.flags.filter((x) => x.set).map((x) => x.name));
  return d.listedAs === "pending" || (set.has("pending") && !set.has("confirmed"));
}

function faultsOf(d: DtcReport): ReportModule["faults"] {
  return d.faults.map((f) => ({
    code: f.detail.code,
    state: isPending(f.detail) ? "pending" : "stored",
    meaning: f.maker?.length ? f.maker.map((m) => m.text).join("; ") : f.meaning.text,
    trust: f.maker?.length
      ? `maker meaning, ${f.maker[0]?.confidence} confidence`
      : `${f.meaning.source}, ${f.meaning.confidence} confidence${f.meaning.reviewed ? "" : ", unchecked"}`,
  }));
}

/** Read what the report shows. A lost link throws, so a part-read car never looks complete. */
export async function collectHealthReport(t: DiagTransport, o: ReportTarget, at = new Date()): Promise<HealthReport> {
  const c = new DiagClient(t);
  const full = o.scheme === "enet";
  const plan = full ? scanPlan("enet", {}) : undefined;
  const scanned = plan ? await scanModules(c, plan.addresses) : { alive: [o.target], complete: true };
  const rows = loadModules();
  const kind = full ? "uds" : o.kind;
  const modules: ReportModule[] = [];
  for (const address of scanned.alive) {
    const row: ReportModule = { name: full ? describeModule(address, rows).label : "Engine (the one module asked)", faults: [] };
    try {
      row.faults = faultsOf(await collectDtcReport(t, kind, address, { freeze: false, readiness: false, names: full ? {} : undefined }));
    } catch (e) {
      if (e instanceof LinkError || !(e instanceof NegativeResponse || e instanceof TimeoutError)) throw e;
      row.unreadable = true;
    }
    modules.push(row);
  }
  const engine = full ? ENGINE : o.target;
  let vin: string | undefined;
  try {
    vin = o.kind === "obd" && !full ? await c.readVinObd(engine) : await c.readVinUds(engine);
  } catch (e) {
    if (e instanceof LinkError) throw e;
  }
  let readiness: HealthReport["readiness"] = null;
  if (!full || scanned.alive.includes(engine)) {
    try {
      // Asked on its own: an engine that will not list its faults must not stop the whole report.
      const s = (await readReadiness(t, engine)).sinceClear;
      readiness = {
        lampOn: s.lampOn,
        storedFaultCount: s.storedFaultCount,
        monitors: s.monitors.filter((m) => m.available).map((m) => ({ name: m.name, done: m.complete })),
      };
    } catch (e) {
      if (!(e instanceof NegativeResponse || e instanceof TimeoutError || e instanceof RangeError)) throw e;
    }
  }
  const d = vin ? decodeVin(vin) : undefined;
  const vehicle = d?.ok
    ? [
        ...(d.maker ? [{ label: "Maker", value: d.maker.make }] : []),
        ...(d.modelYear.candidates.length ? [{ label: "Model year", value: String(d.modelYear.usRuleYear ?? d.modelYear.candidates.join(" or ")) }] : []),
      ]
    : [];
  return {
    at,
    source: o.simulated ? "simulator" : "car",
    vin,
    vehicle,
    scope: plan
      ? `addresses 0x00 to 0xEF were tried${scanned.complete ? "" : ", and the scan stopped early"}`
      : "one module only, because this adapter has no module scan",
    modules,
    readiness,
  };
}
