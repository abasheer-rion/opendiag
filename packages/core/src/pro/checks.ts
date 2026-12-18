import { DiagClient } from "../client.ts";
import { expectPositive } from "../uds.ts";
import { obdRequest } from "../obd.ts";
import { at } from "../util.ts";
import type { Step } from "./jobs.ts";
import { CheckFailed } from "./jobs.ts";

export const MIN_VOLTS = 12.5;

export interface CheckTile {
  id: "ignition" | "engine" | "parked" | "battery";
  /** Plain label for the tile. */
  label: string;
  ok: boolean;
  detail: string;
}

export async function obdPid(c: DiagClient, target: number, p: number): Promise<number[]> {
  const body = expectPositive(0x01, await c.transport.request(target, obdRequest(0x01, p), 600));
  if (at(body, 0) !== p) throw new Error("unexpected reply");
  return [...body.subarray(1)];
}

/**
 * Reads the car's state fresh and returns one tile per check. Unreadable means red, never green.
 * Ignition on, engine off, car standing still, battery at least 12.5 V.
 */
export async function readChecks(c: DiagClient, engine: number, minVolts = MIN_VOLTS): Promise<CheckTile[]> {
  const out: CheckTile[] = [];
  let rpm: number | undefined;
  try {
    const [a = 0, b = 0] = await obdPid(c, engine, 0x0c);
    rpm = (a * 256 + b) / 4;
    out.push({ id: "ignition", label: "Ignition", ok: true, detail: "On" });
  } catch {
    out.push({ id: "ignition", label: "Ignition", ok: false, detail: "The car did not answer. Turn the ignition on, engine off." });
  }
  out.push(
    rpm === undefined
      ? { id: "engine", label: "Engine", ok: false, detail: "Could not read it" }
      : { id: "engine", label: "Engine", ok: rpm === 0, detail: rpm === 0 ? "Off" : "Running. Switch it off first." },
  );
  let speed: number | undefined;
  try {
    speed = (await obdPid(c, engine, 0x0d))[0];
  } catch {
    speed = undefined;
  }
  out.push(
    speed === undefined
      ? { id: "parked", label: "Parked", ok: false, detail: "Could not read it" }
      : { id: "parked", label: "Parked", ok: speed === 0, detail: speed === 0 ? "Standing still" : "The car is moving" },
  );
  try {
    const [a = 0, b = 0] = await obdPid(c, engine, 0x42);
    const v = (a * 256 + b) / 1000;
    out.push({ id: "battery", label: "Battery", ok: v >= minVolts, detail: v >= minVolts ? `${v.toFixed(1)} V` : `${v.toFixed(1)} V is too low. Needs ${minVolts} V. Connect a charger.` });
  } catch {
    out.push({ id: "battery", label: "Battery", ok: false, detail: "Could not read the voltage, so we stop." });
  }
  return out;
}

/** The four checks as job steps. Each reads fresh and throws if red, before anything is sent. */
export function checkSteps(c: DiagClient, engine: number, minVolts = MIN_VOLTS): Step[] {
  const one = (id: CheckTile["id"], label: string): Step => ({
    id: `check-${id}`,
    label,
    kind: "check",
    async run() {
      const t = (await readChecks(c, engine, minVolts)).find((x) => x.id === id);
      if (!t?.ok) throw new CheckFailed(t?.detail ?? "Check failed");
      return t.detail;
    },
  });
  return [one("ignition", "Ignition is on"), one("engine", "Engine is off"), one("parked", "Car is parked"), one("battery", "Battery is strong enough")];
}

/**
 * Right car, confirmed by two modules. The car's number is read fresh from the engine computer and
 * from at least one other module in `others`. Every number that is read must equal the one the
 * session recorded, and at least one other module must answer. Unreadable is red.
 */
export function rightCarStep(c: DiagClient, vin: string, engine: number, others: readonly number[]): Step {
  return {
    id: "right-car",
    label: "Right car, confirmed by two modules",
    kind: "check",
    async run() {
      const bad = new CheckFailed("The car's number does not match from two modules. Stopping.");
      const e = await c.readVinUds(engine).catch(() => "");
      if (!vin || e !== vin) throw bad;
      let matched = 0;
      for (const a of others.filter((x) => x !== engine)) {
        const v = await c.readVinUds(a).catch(() => "");
        if (v === "") continue;
        if (v !== vin) throw bad;
        matched++;
      }
      if (matched === 0) throw bad;
      return "Matches";
    },
  };
}
