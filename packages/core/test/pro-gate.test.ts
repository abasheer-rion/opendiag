import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CAR_FEM_ADDRESS, FEATURES, PRO_ADAPTERS, PRO_CAR_PACK, PRO_SIM_PACK, REAL_CAR_ACK, STAGE_MESSAGE, WritesNotEnabled,
  assertWritesEnabled, featureNeedsAck, featureRefusal, featuresFor, packFor, protectionOf,
} from "../src/pro/index.ts";
import { blockedWord } from "../../lab/src/policy.ts";
import { loadModules } from "../src/vehicles.ts";

const enet = PRO_ADAPTERS.find((a) => a.id === "enet")!;
const sim = PRO_ADAPTERS.find((a) => a.id === "sim")!;

test("[SR-012] the owner switch: a real car is refused until Real car mode is on, the simulator never needs it", () => {
  assert.throws(() => assertWritesEnabled(enet), (e) => e instanceof WritesNotEnabled && e.message === STAGE_MESSAGE);
  assert.throws(() => assertWritesEnabled(enet, { realCar: false }), WritesNotEnabled);
  assert.throws(() => assertWritesEnabled(enet, { realCar: true }), WritesNotEnabled);
  assert.throws(() => assertWritesEnabled(enet, { realCar: true, fSeries: false }), WritesNotEnabled);
  assert.doesNotThrow(() => assertWritesEnabled(enet, { realCar: true, fSeries: true }));
  assert.doesNotThrow(() => assertWritesEnabled(sim));
  assert.doesNotThrow(() => assertWritesEnabled(sim, { realCar: false }));
  // The switch never opens a door for an adapter that is neither.
  assert.throws(() => assertWritesEnabled({ grade: "none" }, { realCar: true }), WritesNotEnabled);
});

test("[SR-012] a simulated feature is never allowed on a real car, and a real-car feature never on the simulator", () => {
  const simF = FEATURES.find((f) => f.confidence === "simulated")!;
  const carF = FEATURES.find((f) => f.scope === "car")!;
  assert.match(featureRefusal(simF, enet) ?? "", /never written to a real car/);
  assert.equal(featureRefusal(simF, sim), undefined);
  assert.equal(featureRefusal(carF, enet), undefined);
  assert.match(featureRefusal(carF, sim) ?? "", /real car/);
  // Even a mislabelled scope cannot sneak a simulated entry through.
  assert.match(featureRefusal({ confidence: "simulated", scope: "car" }, enet) ?? "", /simulated/);
  assert.ok(featuresFor(enet).every((f) => f.confidence !== "simulated"));
  assert.ok(featuresFor(sim).every((f) => f.confidence === "simulated"));
});

test("every real-car entry is unverified, needs the agreement, and has its own non-simulator pack", () => {
  const cars = FEATURES.filter((f) => f.scope === "car");
  assert.ok(cars.length >= 1);
  for (const f of cars) {
    assert.equal(f.confidence, "unverified", f.id);
    assert.equal(featureNeedsAck(f), true);
    assert.equal(packFor(f), PRO_CAR_PACK);
    assert.ok(PRO_CAR_PACK.coding.some((o) => o.id === f.optionId));
  }
  assert.notEqual(PRO_CAR_PACK.simulator_only, true, "the simulator-only flag is what stops a pack reaching a real adapter");
  assert.equal(PRO_SIM_PACK.simulator_only, true);
  assert.equal(REAL_CAR_ACK, "I will test this on my car");
});

test("[SR-047] real-car entries pass the write policy: lighting only, no emissions, safety or mileage words", () => {
  for (const o of PRO_CAR_PACK.coding) {
    assert.equal(blockedWord(o), undefined, o.id);
    assert.equal(o.category, "lighting");
    assert.ok(o.integrity?.checksum, "no checksum rule, no write");
  }
});

test("[SR-010] safety modules stay read only for every use, on a real adapter too", () => {
  const rows = loadModules();
  const none = new Set<number>();
  for (const a of [0x01, 0x0d, 0x29, 0x2a, 0x30]) {
    assert.equal(protectionOf(a, rows, none).protected, true, `clear 0x${a.toString(16)}`);
    assert.equal(protectionOf(a, rows, none, { kind: "code", category: "lighting" }).protected, true, `code 0x${a.toString(16)}`);
  }
  // The body module: lighting only. Clearing and everything else stays refused.
  assert.equal(protectionOf(CAR_FEM_ADDRESS, rows, none, { kind: "code", category: "lighting" }).protected, false);
  assert.equal(protectionOf(CAR_FEM_ADDRESS, rows, none, { kind: "code", category: "comfort" }).protected, true);
  assert.equal(protectionOf(CAR_FEM_ADDRESS, rows, none, { kind: "clear" }).protected, true);
  // A made-up module address means nothing on a real car: with no simulated set it is just an unknown module.
  assert.equal(protectionOf(0x6b, rows, none).protected, true);
});
