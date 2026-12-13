/**
 * Every live value a car can list through standard OBD-II (mode 01). The car says which numbers it
 * supports; this file turns those into names and units. A number we have no formula for is still
 * listed and read, as a raw number. Status words and settings are not sensors and are left out.
 * Formulas are the public SAE J1979 ones.
 */
import { PIDS, type PidDef } from "./obd.ts";
import { at } from "./util.ts";
import type { Bytes } from "./util.ts";

const a = (d: Bytes) => at(d, 0);
const ab = (d: Bytes) => at(d, 0) * 256 + at(d, 1);
const pct = (d: Bytes) => (a(d) * 100) / 255;
const trim = (d: Bytes) => (a(d) - 128) * (100 / 128);
const ratio = (d: Bytes) => (ab(d) * 2) / 65536;
const def = (pid: number, name: string, unit: string, bytes: number, decode: (d: Bytes) => number): PidDef => ({ pid, name, unit, bytes, decode });
/** A run of the same kind of sensor, numbered from `first`. */
const run = (first: number, names: readonly string[], unit: string, bytes: number, decode: (d: Bytes) => number) => names.map((n, i) => def(first + i, n, unit, bytes, decode));
const O2 = ["1 bank 1", "2 bank 1", "3 bank 1", "4 bank 1", "1 bank 2", "2 bank 2", "3 bank 2", "4 bank 2"];

const MORE: PidDef[] = [
  def(0x08, "Short fuel trim bank 2", "%", 1, trim),
  def(0x09, "Long fuel trim bank 2", "%", 1, trim),
  def(0x0a, "Fuel pressure", "kPa", 1, (d) => a(d) * 3),
  ...run(0x14, O2.map((n) => `Oxygen sensor ${n} voltage`), "V", 2, (d) => a(d) / 200),
  def(0x21, "Distance with warning light on", "km", 2, ab),
  def(0x22, "Fuel rail pressure (vacuum referenced)", "kPa", 2, (d) => ab(d) * 0.079),
  def(0x23, "Fuel rail gauge pressure", "kPa", 2, (d) => ab(d) * 10),
  ...run(0x24, O2.map((n) => `Oxygen sensor ${n} mixture`), "λ", 4, ratio),
  def(0x2c, "Commanded EGR", "%", 1, pct),
  def(0x2d, "EGR error", "%", 1, trim),
  def(0x2e, "Commanded evaporative purge", "%", 1, pct),
  def(0x30, "Warm-ups since codes cleared", "", 1, a),
  def(0x31, "Distance since codes cleared", "km", 2, ab),
  def(0x32, "Evaporative system vapour pressure", "Pa", 2, (d) => (ab(d) > 32767 ? ab(d) - 65536 : ab(d)) / 4),
  ...run(0x34, O2.map((n) => `Wideband oxygen sensor ${n} mixture`), "λ", 4, ratio),
  ...run(0x3c, ["bank 1 sensor 1", "bank 2 sensor 1", "bank 1 sensor 2", "bank 2 sensor 2"].map((n) => `Catalyst temperature ${n}`), "°C", 2, (d) => ab(d) / 10 - 40),
  def(0x43, "Absolute load", "%", 2, (d) => (ab(d) * 100) / 255),
  def(0x44, "Commanded mixture", "λ", 2, ratio),
  def(0x45, "Relative throttle position", "%", 1, pct),
  ...run(0x47, ["Throttle position B", "Throttle position C", "Accelerator pedal D", "Accelerator pedal E", "Accelerator pedal F", "Commanded throttle"], "%", 1, pct),
  def(0x4d, "Time run with warning light on", "min", 2, ab),
  def(0x4e, "Time since codes cleared", "min", 2, ab),
  def(0x52, "Ethanol in fuel", "%", 1, pct),
  def(0x53, "Evaporative system absolute pressure", "kPa", 2, (d) => ab(d) / 200),
  ...run(0x55, ["Short secondary oxygen trim bank 1", "Long secondary oxygen trim bank 1", "Short secondary oxygen trim bank 2", "Long secondary oxygen trim bank 2"], "%", 1, trim),
  def(0x59, "Fuel rail absolute pressure", "kPa", 2, (d) => ab(d) * 10),
  def(0x5a, "Relative accelerator pedal", "%", 1, pct),
  def(0x5b, "Hybrid battery remaining", "%", 1, pct),
  def(0x5d, "Fuel injection timing", "°", 2, (d) => ab(d) / 128 - 210),
  def(0x5e, "Engine fuel rate", "L/h", 2, (d) => ab(d) / 20),
  def(0x61, "Driver demand torque", "%", 1, (d) => a(d) - 125),
  def(0x62, "Actual engine torque", "%", 1, (d) => a(d) - 125),
  def(0x63, "Engine reference torque", "Nm", 2, ab),
  def(0x8e, "Engine friction torque", "%", 1, (d) => a(d) - 125),
  def(0xa6, "Odometer", "km", 4, (d) => (ab(d) * 65536 + at(d, 2) * 256 + at(d, 3)) / 10),
];

const NAMED = new Map([...PIDS, ...MORE].map((d) => [d.pid, d]));
/** Status words, settings and lists, not readings. */
const NOT_SENSORS: ReadonlySet<number> = new Set([0x01, 0x02, 0x03, 0x12, 0x13, 0x1c, 0x1d, 0x1e, 0x41, 0x4f, 0x50, 0x51, 0x5f]);

export const isSensor = (pid: number): boolean => Number.isInteger(pid) && pid > 0 && pid <= 0xff && pid % 0x20 !== 0 && !NOT_SENSORS.has(pid);

export interface Sensor {
  pid: number;
  name: string;
  unit: string;
}

export function sensorInfo(pid: number): Sensor {
  const d = NAMED.get(pid);
  return d ? { pid, name: d.name, unit: d.unit } : { pid, name: `Sensor 0x${pid.toString(16).toUpperCase().padStart(2, "0")} (not decoded)`, unit: "raw" };
}

/** The car's own list, turned into the sensors to offer. */
export const sensorsFrom = (supported: readonly number[]): Sensor[] => supported.filter(isSensor).map(sensorInfo);

/** `data` is the bytes after "41 <pid>". A sensor with no formula comes back as its bytes read as one number. */
export function decodeSensor(pid: number, data: Bytes): { pid: number; name: string; value: number; unit: string } | undefined {
  if (!isSensor(pid)) return undefined;
  const d = NAMED.get(pid);
  if (d ? data.length < d.bytes : data.length === 0) return undefined;
  const value = d ? Math.round(d.decode(data) * 100) / 100 : data.subarray(0, 6).reduce((n, b) => n * 256 + b, 0);
  return { ...sensorInfo(pid), value };
}
