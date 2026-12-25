import type { SimVehicle } from "../sim.ts";
import type { SimDtc } from "../sim.ts";
import { SRS_ADDRESS } from "./srs.ts";

/**
 * SIMULATOR ONLY. Cases for the pretend car's airbag module, so the investigator can be practised and tested. The codes here
 * other than the two public seat occupancy codes are made up (93F0xx) and mean nothing on a real car. The status bytes and the
 * record bytes are invented too.
 */
export interface SrsCase {
  id: SrsCaseId;
  label: string;
  /** What a person looking at it should see. */
  about: string;
  dtcs: { code: string; status: number; snapshot?: number[]; extended?: number[] }[];
}

export const SRS_CASE_IDS = ["clean", "seat-mat", "seat-mat-dry", "belt-switch", "crash-flag", "intermittent-connector"] as const;
export type SrsCaseId = (typeof SRS_CASE_IDS)[number];

export const SRS_CASES: readonly SrsCase[] = Object.freeze([
  { id: "clean", label: "Clean", about: "The airbag module lists no codes.", dtcs: [] },
  {
    id: "seat-mat",
    label: "Seat mat fault, failing now",
    about: "The passenger seat occupancy code, failing now, with the light requested.",
    dtcs: [{ code: "930A60", status: 0x89, snapshot: [0x01, 0x02, 0x7b, 0x00, 0x1c, 0x4e, 0x20], extended: [0x01, 0x04] }],
  },
  {
    id: "seat-mat-dry",
    label: "Seat mat fault, stored after drying",
    about: "The same code after the seat was dried: stored, not failing now, light no longer requested. It stays until cleared.",
    dtcs: [{ code: "930A60", status: 0x28, snapshot: [0x01, 0x02, 0x7b, 0x00, 0x1c, 0x4e, 0x20], extended: [0x01, 0x04] }],
  },
  { id: "belt-switch", label: "Belt switch fault", about: "A made-up code for the driver belt buckle switch, failing now, light requested.", dtcs: [{ code: "93F001", status: 0x89, extended: [0x01, 0x02] }] },
  {
    id: "crash-flag",
    label: "Crash flag",
    about: "A made-up crash record and a belt tightener that has fired, with a driver airbag circuit open.",
    dtcs: [
      { code: "93F060", status: 0x89, extended: [0x01, 0x01] },
      { code: "93F061", status: 0x89 },
      { code: "93F020", status: 0x09 },
    ],
  },
  {
    id: "intermittent-connector",
    label: "Intermittent connector fault",
    about: "A made-up seat side airbag circuit code that failed this ignition cycle and is not failing now. The light is not requested.",
    dtcs: [{ code: "93F010", status: 0x2a, snapshot: [0x02, 0x00, 0x7b], extended: [0x01, 0x03] }],
  },
]);

const bytesOf = (code: string): [number, number, number] => [parseInt(code.slice(0, 2), 16), parseInt(code.slice(2, 4), 16), parseInt(code.slice(4, 6), 16)];

/** Puts one case on the pretend car's airbag module. Changes the simulator's own data only. */
export function applySrsCase(car: SimVehicle, id: SrsCaseId): void {
  const c = SRS_CASES.find((x) => x.id === id);
  const ecu = car.ecus.get(SRS_ADDRESS);
  if (!c || !ecu) throw new RangeError("no such airbag case, or the pretend car has no airbag module");
  const snapshots: Record<string, number[]> = {};
  const extended: Record<string, number[]> = {};
  for (const d of c.dtcs) {
    if (d.snapshot) snapshots[d.code] = d.snapshot;
    if (d.extended) extended[d.code] = d.extended;
  }
  ecu.cfg.dtcs = c.dtcs.map((d): SimDtc => ({ bytes: bytesOf(d.code), status: d.status }));
  ecu.cfg.snapshots = snapshots;
  ecu.cfg.extended = extended;
  // The airbag module is never cleared by this app, and the pretend one does not come back after a clear either way.
  delete ecu.cfg.returnsAfterClear;
}
