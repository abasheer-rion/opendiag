/**
 * The profiles that ship with the app, written for an F30 with the N20 engine.
 *
 * UNVERIFIED, every one. Nothing here has been read from a car. The module addresses come from our own module list (the
 * engine computer 0x12, the stability and brake computer 0x29). The identifiers, byte layouts, scales and offsets are
 * placeholders in the shape such values usually take, and every signal says `basis: "guess"`. The Expert data browser is how
 * to find the real ones on the owner's own car. The limits in the checks are guesses too, and the screen says so.
 */
import { checkProfile } from "./log-profile.ts";
import type { CheckDef, Decode, LogProfile, SignalDef, TriggerDef } from "./log-profile.ts";

const DME = 0x12;
const DSC = 0x29;

const dec = (type: Decode["type"], unit: Decode["unit"], scale: number, offset = 0, range?: [number, number], byte = 0): Decode => ({ type, endian: "big", byte, scale, offset, unit, ...(range ? { min: range[0], max: range[1] } : {}) });
const sig = (id: string, label: string, module: number, did: number, hz: number, decode: Decode): SignalDef => ({ id, label, module, did, decode, hz, basis: "guess" });

const S = {
  battery: sig("battery", "Battery voltage", DME, 0xd101, 1, dec("u16", "V", 0.001, 0, [6, 18])),
  rpm: sig("rpm", "Engine speed", DME, 0xd102, 2, dec("u16", "rpm", 0.25, 0, [0, 8000])),
  coolant: sig("coolant", "Coolant temperature", DME, 0xd103, 0.5, dec("u8", "°C", 1, -40, [-40, 150])),
  oil: sig("oil", "Oil temperature", DME, 0xd104, 0.5, dec("u8", "°C", 1, -40, [-40, 180])),
  stft: sig("trim-short", "Short fuel trim", DME, 0xd105, 1, dec("i16", "%", 0.01, 0, [-50, 50])),
  ltft: sig("trim-long", "Long fuel trim", DME, 0xd106, 0.5, dec("i16", "%", 0.01, 0, [-50, 50])),
  boost: sig("boost", "Boost pressure", DME, 0xd107, 4, dec("u16", "kPa", 0.1, 0, [0, 400])),
  lambda: sig("lambda", "Mixture (lambda)", DME, 0xd108, 2, dec("u16", "λ", 0.0001, 0, [0.5, 2])),
  throttle: sig("throttle", "Throttle opening", DME, 0xd109, 2, dec("u8", "%", 100 / 255, 0, [0, 100])),
  pedal: sig("pedal", "Accelerator pedal", DME, 0xd10a, 2, dec("u8", "%", 100 / 255, 0, [0, 100])),
  rail: sig("rail", "Fuel rail pressure", DME, 0xd10b, 2, dec("u16", "bar", 0.1, 0, [0, 300])),
  wheelFL: sig("wheel-fl", "Wheel speed front left", DSC, 0xd201, 2, dec("u16", "km/h", 0.0625, 0, [0, 400])),
  wheelFR: sig("wheel-fr", "Wheel speed front right", DSC, 0xd202, 2, dec("u16", "km/h", 0.0625, 0, [0, 400])),
  wheelRL: sig("wheel-rl", "Wheel speed rear left", DSC, 0xd203, 2, dec("u16", "km/h", 0.0625, 0, [0, 400])),
  wheelRR: sig("wheel-rr", "Wheel speed rear right", DSC, 0xd204, 2, dec("u16", "km/h", 0.0625, 0, [0, 400])),
} as const;

const with_ = (s: SignalDef, hz: number): SignalDef => ({ ...s, decode: { ...s.decode }, hz });
const IDLE = { signal: "rpm", min: 500, max: 1100 };

interface Parts {
  id: string;
  name: string;
  description: string;
  durationS: number | null;
  signals: SignalDef[];
  triggers?: TriggerDef[];
  checks?: CheckDef[];
}

const make = (p: Parts): LogProfile => {
  const r = checkProfile({
    schema: 1,
    id: p.id,
    name: p.name,
    version: 1,
    description: `Not read on a real car yet. ${p.description}`,
    car: "BMW F30 with the N20 engine",
    status: "unverified",
    durationS: p.durationS,
    signals: p.signals,
    triggers: p.triggers ?? [],
    checks: p.checks ?? [],
  });
  if (!r.ok) throw new Error(`built-in log profile ${p.id}: ${r.why}`);
  return r.profile;
};

export const BUILTIN_PROFILES: readonly LogProfile[] = Object.freeze([
  make({
    id: "battery-voltage",
    name: "Battery voltage",
    description: "Watches the supply voltage with the engine speed beside it, so a dip can be matched to starting or idling.",
    durationS: null,
    signals: [S.battery, S.rpm],
    triggers: [{ signal: "battery", when: "below", value: 11.8, mark: "Voltage under 11.8 V" }],
    checks: [
      { id: "idle-battery", name: "Battery stays at or above 12.4 V at idle for 60 s", kind: "within", signal: "battery", min: 12.4, forS: 60, when: IDLE, warnMargin: 0.2 },
      { id: "charging", name: "Charging between 13.2 V and 15.0 V while running for 30 s", kind: "within", signal: "battery", min: 13.2, max: 15, forS: 30, when: { signal: "rpm", min: 1200 }, warnMargin: 0.2 },
    ],
  }),
  make({
    id: "engine-speed",
    name: "Engine speed",
    description: "Engine speed on its own, a little faster than the others.",
    durationS: null,
    signals: [with_(S.rpm, 5)],
  }),
  make({
    id: "temperatures",
    name: "Coolant and oil temperature",
    description: "Both temperatures, slowly, for a warm-up or a long drive.",
    durationS: null,
    signals: [S.coolant, S.oil],
    checks: [{ id: "warm-up", name: "Coolant reaches 80 °C within 15 min", kind: "reaches", signal: "coolant", value: 80, direction: "at-least", withinS: 900 }],
  }),
  make({
    id: "fuel-trim",
    name: "Fuel trim and mixture",
    description: "Short and long fuel trim and the mixture, with the engine speed.",
    durationS: 180,
    signals: [S.stft, S.ltft, S.lambda, S.rpm],
    checks: [
      { id: "trim-short", name: "Short fuel trim within 10 % either way at idle for 60 s", kind: "within", signal: "trim-short", min: -10, max: 10, forS: 60, when: IDLE, warnMargin: 2 },
      { id: "trim-long", name: "Long fuel trim within 10 % either way at idle for 60 s", kind: "within", signal: "trim-long", min: -10, max: 10, forS: 60, when: IDLE, warnMargin: 2 },
    ],
  }),
  make({
    id: "boost",
    name: "Boost",
    description: "Boost pressure with throttle and pedal, for a drive.",
    durationS: 300,
    signals: [S.boost, S.rpm, S.throttle, S.pedal],
  }),
  make({
    id: "throttle-pedal",
    name: "Throttle and pedal",
    description: "Press the pedal slowly and watch whether the throttle follows.",
    durationS: 120,
    signals: [with_(S.pedal, 4), with_(S.throttle, 4), S.rpm],
    checks: [{ id: "pedal-follows", name: "Pedal and throttle within 15 % of each other for 20 s", kind: "spread", signals: ["pedal", "throttle"], maxSpread: 15, when: { signal: "pedal", min: 5 } }],
  }),
  make({
    id: "rail-pressure",
    name: "Fuel rail pressure",
    description: "High pressure fuel rail with the engine speed.",
    durationS: 120,
    signals: [S.rail, S.rpm],
  }),
  make({
    id: "wheel-speeds",
    name: "Wheel speeds",
    description: "Four wheel speeds from the brake computer, read only. The brake computer is a protected module: a real car refuses these reads until a bench result says they are free of side effects.",
    durationS: 120,
    signals: [S.wheelFL, S.wheelFR, S.wheelRL, S.wheelRR],
    checks: [{ id: "wheels-agree", name: "Wheel speeds within 3 km/h of each other above 10 km/h", kind: "spread", signals: ["wheel-fl", "wheel-fr", "wheel-rl", "wheel-rr"], maxSpread: 3, when: { signal: "wheel-fl", min: 10 } }],
  }),
  make({
    id: "idle-check",
    name: "Idle check",
    description: "Two minutes at idle with the engine warm: voltage, speed, trims, mixture, throttle and coolant.",
    durationS: 120,
    signals: [S.battery, S.rpm, S.coolant, S.stft, S.ltft, S.lambda, S.throttle],
    triggers: [{ signal: "battery", when: "below", value: 11.8, mark: "Voltage under 11.8 V" }],
    checks: [
      { id: "idle-battery", name: "Battery stays at or above 12.4 V at idle for 60 s", kind: "within", signal: "battery", min: 12.4, forS: 60, when: IDLE, warnMargin: 0.2 },
      { id: "idle-steady", name: "Idle speed stays between 600 and 1000 rpm for 60 s", kind: "within", signal: "rpm", min: 600, max: 1000, forS: 60, when: IDLE, warnMargin: 50 },
      { id: "trim-short", name: "Short fuel trim within 10 % either way at idle for 60 s", kind: "within", signal: "trim-short", min: -10, max: 10, forS: 60, when: IDLE, warnMargin: 2 },
      { id: "trim-long", name: "Long fuel trim within 10 % either way at idle for 60 s", kind: "within", signal: "trim-long", min: -10, max: 10, forS: 60, when: IDLE, warnMargin: 2 },
    ],
  }),
  make({
    id: "cold-start",
    name: "Cold start",
    description: "Start with the engine cold and let it warm up: voltage, speed and both temperatures for 15 minutes.",
    durationS: 900,
    signals: [S.battery, S.rpm, S.coolant, S.oil],
    triggers: [{ signal: "battery", when: "below", value: 9.6, mark: "Voltage under 9.6 V" }],
    checks: [
      { id: "warm-up", name: "Coolant reaches 80 °C within 15 min", kind: "reaches", signal: "coolant", value: 80, direction: "at-least", withinS: 900 },
      { id: "idle-battery", name: "Battery stays at or above 12.4 V at idle for 60 s", kind: "within", signal: "battery", min: 12.4, forS: 60, when: IDLE, warnMargin: 0.2 },
    ],
  }),
]);

export const BUILTIN_IDS: ReadonlySet<string> = new Set(BUILTIN_PROFILES.map((p) => p.id));
export const builtinProfile = (id: string): LogProfile | undefined => BUILTIN_PROFILES.find((p) => p.id === id);
