import { demoCar, DEMO_CAR_VIN, DEMO_CAR_ENGINE, encodeDtc } from "../demo-car.ts";
import { asciiBytes } from "../util.ts";
import type { SimVehicle } from "../sim.ts";
import { DRL_DID, SIM_LIGHT_MODULE, SIM_LIGHT_SOFTWARE, drlBlock } from "./features.ts";
import { simLogDids } from "./log-sim.ts";

/** Reuses the demo car, then adds what Pro needs to practise on: ignition and battery state, learned values, a fault that returns after a clear, and a made-up light module. */
export const PRO_CAR_VIN = DEMO_CAR_VIN;
export const PRO_ENGINE = DEMO_CAR_ENGINE;
export const SIM_MODULES: ReadonlySet<number> = new Set([SIM_LIGHT_MODULE]);

export interface Adaptation {
  address: number;
  did: number;
  name: string;
}

/** Learned values we back up before any clear. Made-up blocks in the simulator. */
export const ADAPTATIONS: readonly Adaptation[] = Object.freeze([
  { address: 0x12, did: 0x4000, name: "Fuel trim learned values" },
  { address: 0x18, did: 0x4010, name: "Gear shift learned values" },
]);

export interface ProCarState {
  volts: number;
  rpm: number;
  speed: number;
  ignition: boolean;
  /** What the pretend car's engine computer reports for the standard mileage value. Nothing in the app can set it: tests do. */
  odometerKm: number;
}

export interface ProCar {
  car: SimVehicle;
  state: ProCarState;
  /** Ignition off makes every module go quiet, like the real thing. */
  setIgnition(on: boolean): void;
}

const u16 = (n: number): number[] => {
  const v = Math.max(0, Math.min(0xffff, Math.round(n)));
  return [v >> 8, v & 0xff];
};

export function proCar(opts: { clock?: () => number; drl?: number } = {}): ProCar {
  const clock = opts.clock ?? Date.now;
  const car = demoCar({ clock });
  const state: ProCarState = { volts: 12.8, rpm: 0, speed: 0, ignition: true, odometerKm: 84213.4 };

  const engine = car.ecus.get(PRO_ENGINE);
  if (engine) {
    engine.cfg.livePids = {
      ...engine.cfg.livePids,
      0x0c: () => u16(state.rpm * 4),
      0x0d: () => [state.speed],
      0x42: () => u16(state.volts * 1000),
      0xa6: () => {
        const v = Math.max(0, Math.min(0xffffffff, Math.round(state.odometerKm * 10)));
        return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
      },
    };
    // P0011 has a cause that is still there: it comes straight back after a clear.
    engine.cfg.returnsAfterClear = [{ bytes: [...encodeDtc("P0011"), 0x00], status: 0x09 }];
    (engine.cfg.dids as Record<number, number[]>)[ADAPTATIONS[0]!.did] = [0x7f, 0x80, 0x82, 0x7e, 0x01, 0x02, 0x03, 0x04];
  }
  const gearbox = car.ecus.get(0x18);
  if (gearbox) {
    gearbox.cfg.dids = { ...gearbox.cfg.dids, [ADAPTATIONS[1]!.did]: [0x10, 0x20, 0x30, 0x40, 0x50, 0x60] };
  }

  // The practice car answers the data identifiers of the built-in log profiles with made-up idle values that move a little with the clock.
  for (const [address, table] of simLogDids(clock)) {
    const ecu = car.ecus.get(address);
    if (ecu) ecu.cfg.dids = Object.defineProperties({ ...ecu.cfg.dids }, table) as Record<number, number[]>;
  }

  car.add(SIM_LIGHT_MODULE, {
    vin: PRO_CAR_VIN,
    dids: {
      0xf187: asciiBytes("SIM-PART-LIGHT"),
      0xf18c: asciiBytes("SIM0000456"),
      0xf191: asciiBytes("HW-LIGHT-01"),
      0xf195: asciiBytes(SIM_LIGHT_SOFTWARE),
      [DRL_DID]: drlBlock(opts.drl ?? 0),
    },
    livePids: { 0x42: () => u16(state.volts * 1000) },
    writableDids: [DRL_DID],
    securityLevel: 1,
    dtcs: [],
  });

  const setIgnition = (on: boolean) => {
    state.ignition = on;
    for (const e of new Set(car.ecus.values())) e.faults.offline = !on;
  };
  return { car, state, setIgnition };
}
