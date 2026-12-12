// Drawn data for the hero demo. Everything here is invented. No real car or adapter was used.

export const DEMO_VIN = "SIMULATED00000000";

export interface DemoFault {
  code: string;
  title: string;
  meaning: string;
  module: string;
}

export const DEMO_FAULTS: readonly DemoFault[] = [
  { code: "P0301", title: "Cylinder 1 misfire", module: "Engine control", meaning: "The engine skipped a firing on one cylinder. You may feel a rough idle. Worn spark plugs or a weak coil are the usual causes." },
  { code: "P0420", title: "Exhaust cleaner below target", module: "Engine control", meaning: "The part that cleans the exhaust is working less well than expected. On its own it is not urgent, but it can fail an inspection." },
  { code: "P0562", title: "System voltage low", module: "Body control", meaning: "The electrical system dipped below its normal level. A tired battery or a loose terminal is a good first thing to look at." },
];

export type ModuleState = "ok" | "faults" | "noreply";

export interface DemoModule {
  name: string;
  state: ModuleState;
  faults?: number;
}

export const DEMO_MODULES: readonly DemoModule[] = [
  { name: "Engine control", state: "faults", faults: 2 },
  { name: "Transmission", state: "ok" },
  { name: "Stability control", state: "ok" },
  { name: "Power steering", state: "ok" },
  { name: "Instrument cluster", state: "ok" },
  { name: "Body control", state: "faults", faults: 1 },
  { name: "Airbag", state: "ok" },
  { name: "Climate", state: "ok" },
  { name: "Gateway", state: "ok" },
  { name: "Park assist", state: "noreply" },
  { name: "Headlights", state: "ok" },
  { name: "Infotainment", state: "ok" },
];

export function moduleChip(m: DemoModule): string {
  return m.state === "ok" ? "OK" : m.state === "noreply" ? "No reply" : `${m.faults} ${m.faults === 1 ? "fault" : "faults"}`;
}

export const CONNECT_STEPS = [
  { doing: "Searching for an adapter", done: "Simulated adapter found" },
  { doing: "Connecting", done: "Link up" },
  { doing: "Reading the VIN", done: DEMO_VIN },
  { doing: "Scanning modules", done: "Scan finished" },
] as const;

/** When each connect step starts, in ms. The scan lasts SCAN_MS, then the app opens. */
export const STEP_AT = [0, 700, 1400, 2100] as const;
export const SCAN_MS = 1500;
export const READY_AT = STEP_AT[3] + SCAN_MS + 250;
/** Module rows appear in this many batches while the scan bar fills. */
export const SCAN_BATCHES = 3;
