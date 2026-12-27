// The printable car report, made from a finished scan kept in this browser. It only reshapes what the scan holds:
// the page itself is built by core/src/car-report.ts. Nothing here reads a car, asks a server or fills a gap.
import { buildCarReport, carReportHtml, type CarReportFault, type CarReportInput, type CarReportModule } from "../../../../core/src/car-report.ts";
import type { DtcDetail } from "../../../../core/src/dtc-detail.ts";
import type { ModuleFault, ScanRecord } from "../car/scan.ts";
import { exactCode, makerLine, meaning, type CodeText } from "../scan/results.ts";

/** Where the standard OBD questions go for the engine computer. */
const ENGINE_ADDRESS = 0x7e0;
const ODOMETER_SOURCE = "standard mileage value (mode 01, A6) from the engine computer";

const fault = (d: DtcDetail | ModuleFault, table: CodeText, vin: string | null): CarReportFault => ({
  code: exactCode(d),
  text: meaning(d, table) ?? makerLine(d, table, vin)?.text ?? "",
  ...(d.status !== undefined ? { status: d.status } : {}),
  ...(d.listedAs ? { list: d.listedAs } : {}),
  ...(d.listedAs === "permanent" ? { permanent: true } : {}),
});

/** Only a scan that finished makes a report. A cut-off scan says so on the screen and offers none. */
export const canReport = (r: ScanRecord): boolean => r.outcome === "complete";

export function carReportInput(r: ScanRecord, table: CodeText, o: { made: string; notes?: string; carName?: string }): CarReportInput {
  const e = r.engine;
  const notRead: CarReportInput["notRead"] = [];
  const engineLists = [["stored", e.stored], ["pending", e.pending], ["permanent", e.permanent]] as const;
  for (const [name, list] of engineLists) if (list === null) notRead.push({ address: ENGINE_ADDRESS, why: `the engine computer's ${name} list was not answered` });
  const engineAnswered = engineLists.some(([, l]) => l !== null);
  const modules: CarReportModule[] = [];
  if (engineAnswered) {
    modules.push({
      address: ENGINE_ADDRESS,
      name: "Engine computer (OBD)",
      answered: true,
      faultsRead: true,
      faults: engineLists.flatMap(([, l]) => (l ?? []).map((d) => fault(d, table, r.vin))),
    });
  }
  for (const m of r.modules.list) {
    const part = m.identification.find((i) => i.name === "partNumber");
    const sw = m.identification.find((i) => i.name === "softwareVersion");
    modules.push({
      address: m.address,
      name: m.label,
      answered: true,
      faultsRead: m.faults !== null,
      // Checks that have not run yet are listed too: nothing the module gave is left out.
      faults: [...(m.faults ?? []), ...m.notRun].map((d) => fault(d, table, r.vin)),
      ...(part ? { partNumber: part.text ?? part.hex } : {}),
      ...(sw ? { software: sw.text ?? sw.hex } : {}),
    });
  }
  const km = r.odometer.km;
  return {
    scanned: r.started,
    made: o.made,
    practice: r.simulated,
    vin: r.vin,
    ...(o.carName ? { carName: o.carName } : {}),
    complete: r.outcome === "complete",
    modules,
    notRead,
    mileage: km !== null ? { km, source: ODOMETER_SOURCE } : null,
    ...(km === null ? { mileageWhy: r.odometer.why === "not-supported" ? "This car does not list the standard mileage value." : "The car did not give a mileage reading." } : {}),
    ...(o.notes ? { notes: o.notes } : {}),
  };
}

export const carReportPage = (r: ScanRecord, table: CodeText, o: { made: string; notes?: string; carName?: string }): string => carReportHtml(buildCarReport(carReportInput(r, table, o)));
