import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeSensor, isSensor, sensorsFrom } from "../src/sensors.ts";

test("sensors: status words and list markers are not offered", () => {
  assert.deepEqual(sensorsFrom([0x01, 0x0c, 0x20, 0x1c]).map((s) => s.name), ["Engine speed"]);
  assert.equal(isSensor(0x100), false);
});

test("sensors: known ones are decoded, the rest come back raw", () => {
  assert.equal(decodeSensor(0xa6, Uint8Array.of(0, 1, 0, 0))?.value, 6553.6);
  assert.equal(decodeSensor(0x32, Uint8Array.of(0xff, 0xfc))?.value, -1);
  assert.deepEqual(decodeSensor(0x70, Uint8Array.of(1, 2)), { pid: 0x70, name: "Sensor 0x70 (not decoded)", unit: "raw", value: 258 });
  assert.equal(decodeSensor(0x0c, Uint8Array.of(1)), undefined);
});
