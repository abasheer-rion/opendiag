// Made-up readings for the simulated car. Nothing here was read from a real one.
import { convertText, type Units } from "../settings/units.ts";

export interface SimFault {
  code: string;
  text: string;
  /** Values saved when it happened. */
  freeze?: readonly (readonly [string, string])[];
}

const MISFIRE: SimFault = {
  code: "P0301",
  text: "Cylinder 1 misfire",
  freeze: [["Engine speed", "1726 rpm"], ["Road speed", "60 km/h"], ["Coolant", "83 °C"], ["Engine load", "30 %"]],
};

export const ENGINE_MEMORY: readonly SimFault[] = [MISFIRE];
export const PERMANENT: readonly SimFault[] = [MISFIRE];
export const PENDING: readonly SimFault[] = [{ code: "P0171", text: "Fuel mixture too lean, bank 1", freeze: [["Engine speed", "820 rpm"], ["Road speed", "0 km/h"], ["Coolant", "71 °C"]] }];
export const INFO_MEMORY: readonly SimFault[] = [
  { code: "SIM-01", text: "Low battery voltage while parked" },
  { code: "SIM-02", text: "A module woke the car overnight" },
  { code: "SIM-03", text: "Short loss of one network message" },
];

/** The same faults with their saved values in the reader's units. */
export const inUnits = (list: readonly SimFault[], u?: Units): SimFault[] =>
  list.map((f) => (f.freeze ? { ...f, freeze: f.freeze.map(([k, v]) => [k, convertText(v, u)] as const) } : f));

const cell = (v: string): string => `"${v.replaceAll('"', '""')}"`;

/** One fault memory as CSV. The first line says the data is made up. */
export const faultsCsv = (name: string, list: readonly SimFault[]): string =>
  [
    cell(`SIMULATED. ${name}. Not read from a real car.`),
    "Code,Fault,Saved values",
    ...list.map((f) => [f.code, f.text, (f.freeze ?? []).map(([k, v]) => `${k} ${v}`).join("; ")].map(cell).join(",")),
    "",
  ].join("\n");

/** Rough charge from a resting 12 V battery voltage. An estimate, not a health test. */
export function chargeEstimate(volts: number): number {
  const points = [[11.9, 0], [12.0, 25], [12.2, 50], [12.4, 75], [12.7, 100]] as const;
  if (volts <= points[0][0]) return 0;
  for (let i = 1; i < points.length; i++) {
    const [v1, p1] = points[i]!;
    const [v0, p0] = points[i - 1]!;
    if (volts <= v1) return Math.round(p0 + ((volts - v0) / (v1 - v0)) * (p1 - p0));
  }
  return 100;
}

/** Different codes across the simulated memories. */
export const storedFaults = (): number => new Set([...ENGINE_MEMORY, ...INFO_MEMORY, ...PERMANENT, ...PENDING].map((f) => f.code)).size;
