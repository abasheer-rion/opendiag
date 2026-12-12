import { asciiBytes } from "./util.ts";
import { SimVehicle } from "./sim.ts";
import type { SimDtc, SimEcuConfig } from "./sim.ts";
import { demoCodingBlock } from "./demo.ts";

/**
 * SIMULATOR ONLY. A made-up F-series style BMW for demos and tests. Nothing here was read from a
 * real car or taken from a vendor database. The VIN, the order text, the module list and the
 * fault list are invented. Module addresses and names come from our own public-source module
 * table; fault texts come from our own fault data (packages/core/data/dtc).
 */

/** Obviously fake: zeros and a serial of 1 (one letter at position 7 so the US year rule reads 2015). The check digit is valid so the decoder shows a full result. */
export const DEMO_CAR_VIN = "WBA000A05F0000001";

/** Where the simulator keeps its made-up vehicle order. Not a real BMW identifier (see rd11). */
export const DEMO_CAR_ORDER_DID = 0xd0da;

/** Invented order text. The type key KX99 and the layout are made up; the options are in our own table (plus one unknown). */
export const DEMO_CAR_ORDER_TEXT = `F30 KX99 #0415 ${DEMO_CAR_VIN} $255 $258 $851 $0Q9`;

/** The module that holds the made-up coding block (the "body" module in the demo pack). */
export const DEMO_CAR_CODING_MODULE = 0x40;
export const DEMO_CAR_ENGINE = 0x12;

export interface DemoCarFault {
  code: string;
  kind: "stored" | "pending";
}

export interface DemoCarModule {
  address: number;
  /** Short name as in our module table (F family). */
  short: string;
  faults: DemoCarFault[];
}

/** 15 modules on real F-series addresses. */
export const DEMO_CAR_MODULES: readonly DemoCarModule[] = [
  { address: 0x01, short: "ACSM", faults: [] },
  { address: 0x0d, short: "KAFAS", faults: [] },
  { address: 0x10, short: "ZGW", faults: [] },
  {
    address: 0x12,
    short: "DME",
    faults: [
      { code: "P0301", kind: "stored" },
      { code: "P0171", kind: "pending" },
      { code: "P0011", kind: "stored" },
    ],
  },
  { address: 0x18, short: "EGS", faults: [] },
  { address: 0x29, short: "DSC", faults: [{ code: "C0035", kind: "stored" }] },
  { address: 0x2a, short: "EMF", faults: [] },
  { address: 0x30, short: "EPS", faults: [{ code: "C0710", kind: "pending" }] },
  { address: 0x40, short: "FEM", faults: [] },
  { address: 0x56, short: "FZD", faults: [] },
  { address: 0x60, short: "KOMBI", faults: [] },
  { address: 0x63, short: "HU", faults: [{ code: "U0186", kind: "stored" }] },
  { address: 0x64, short: "PDC", faults: [] },
  { address: 0x67, short: "ZBE", faults: [] },
  { address: 0x78, short: "IHKA", faults: [] },
];

/** SAE-style code text to the first two bytes of a UDS DTC, e.g. "P0301" -> [0x03, 0x01]. */
export function encodeDtc(code: string): [number, number] {
  const m = code.match(/^([PCBU])([0-3])([0-9A-F])([0-9A-F])([0-9A-F])$/i);
  if (!m) throw new RangeError(`not a fault code: ${code}`);
  const letter = "PCBU".indexOf((m[1] as string).toUpperCase());
  const n = (i: number) => parseInt(m[i] as string, 16);
  return [(letter << 6) | (n(2) << 4) | n(3), (n(4) << 4) | n(5)];
}

/** Status bytes: stored = test failed + confirmed (the lamp would be on); pending = pending only. */
const STORED = 0x09;
const PENDING_ONLY = 0x04;

const toDtc = (f: DemoCarFault): SimDtc => ({ bytes: [...encodeDtc(f.code), 0x00], status: f.kind === "stored" ? STORED : PENDING_ONLY });

/** Smooth, repeatable sensor values `t` seconds after the car "started". Pure, so tests can check them. */
export interface DemoLive {
  rpm: number;
  coolantC: number;
  speedKmh: number;
  volts: number;
  loadPct: number;
  throttlePct: number;
  intakeC: number;
}

export function demoLive(t: number): DemoLive {
  const tt = Math.max(0, t);
  // One slow drive cycle: stand still, pull away to about 80 km/h, slow down again, every two minutes.
  const cycle = (1 - Math.cos((2 * Math.PI * tt) / 120)) / 2;
  const speedKmh = 80 * cycle;
  const rpm = 780 + 30 * speedKmh + 35 * Math.sin((2 * Math.PI * tt) / 5);
  const coolantC = 90 - 40 * Math.exp(-tt / 240);
  const volts = 13.9 + 0.25 * Math.sin((2 * Math.PI * tt) / 17) + 0.08 * Math.sin((2 * Math.PI * tt) / 3.1);
  const loadPct = 18 + 40 * cycle + 3 * Math.sin((2 * Math.PI * tt) / 6);
  const throttlePct = 12 + 25 * cycle;
  const intakeC = 24 + 6 * (1 - Math.exp(-tt / 400));
  return { rpm, coolantC, speedKmh, volts, loadPct, throttlePct, intakeC };
}

const u8 = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
const u16 = (n: number): number[] => {
  const v = Math.max(0, Math.min(0xffff, Math.round(n)));
  return [v >> 8, v & 0xff];
};

function livePids(t0: number): NonNullable<SimEcuConfig["livePids"]> {
  const at = (ms: number) => demoLive((ms - t0) / 1000);
  return {
    0x04: (ms) => [u8((at(ms).loadPct * 255) / 100)],
    0x05: (ms) => [u8(at(ms).coolantC + 40)],
    0x0c: (ms) => u16(at(ms).rpm * 4),
    0x0d: (ms) => [u8(at(ms).speedKmh)],
    0x0f: (ms) => [u8(at(ms).intakeC + 40)],
    0x11: (ms) => [u8((at(ms).throttlePct * 255) / 100)],
    0x42: (ms) => u16(at(ms).volts * 1000),
  };
}

export interface DemoCarOptions {
  /** Clock in milliseconds. Defaults to Date.now. Tests pass a fixed one. */
  clock?: () => number;
  /** Starting value of the made-up ambient light option (0..2). */
  ambient?: number;
  welcome?: number;
  /** When the engine "started" (ms on the clock). Live values count from here. Defaults to now. */
  startedAt?: number;
}

/** The demo car: 15 modules, a few faults, a freeze frame, readiness data, moving live data, a coding block. */
export function demoCar(opts: DemoCarOptions = {}): SimVehicle {
  const clock = opts.clock ?? Date.now;
  const t0 = opts.startedAt ?? clock();
  const car = new SimVehicle();
  for (const m of DEMO_CAR_MODULES) {
    const dids: Record<number, number[]> = {};
    const cfg: SimEcuConfig = { vin: DEMO_CAR_VIN, dtcs: m.faults.map(toDtc), dids };
    if (m.address === DEMO_CAR_ENGINE) {
      cfg.permanent = m.faults.filter((f) => f.code === "P0301").map(toDtc);
      dids[0xf18c] = asciiBytes("SIM0000123");
      dids[0xf191] = asciiBytes("HW-SIM-01");
      dids[0xf195] = asciiBytes("SW-0.1.0");
      cfg.clock = clock;
      cfg.livePids = livePids(t0);
      // Freeze frame for P0301: load 30 %, coolant 83 C, 1726 rpm, 60 km/h.
      cfg.freeze = { 0x02: [0x03, 0x01], 0x04: [0x4d], 0x05: [0x7b], 0x0c: [0x1a, 0xf8], 0x0d: [0x3c] };
      cfg.snapshots = { "030100": [0x01, 0x02, 0xf4, 0x05, 0x7b, 0xf4, 0x0c, 0x1a, 0xf8] };
      cfg.extended = { "030100": [0x01, 0x03] };
      // Readiness: lamp on with one stored fault; catalyst, evaporative system and oxygen sensor heater not finished.
      cfg.pids = { 0x01: [0x81, 0x07, 0xe5, 0x45] };
    }
    if (m.address === DEMO_CAR_CODING_MODULE) {
      dids[0x3000] = demoCodingBlock(opts.ambient ?? 1, opts.welcome ?? 0);
      dids[DEMO_CAR_ORDER_DID] = asciiBytes(DEMO_CAR_ORDER_TEXT);
    }
    car.add(m.address, cfg);
  }
  // OBD-II address of the engine computer, same data as the BMW-style address.
  const engine = car.ecus.get(DEMO_CAR_ENGINE);
  if (engine) car.ecus.set(0x7e0, engine);
  return car;
}
