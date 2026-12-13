import { test } from "node:test";
import assert from "node:assert/strict";
import { batteryHealth } from "../src/battery.ts";

test("battery: green, yellow and red, engine off and running", () => {
  assert.deepEqual([12.6, 13.4, 12.2, 11.9].map((v) => batteryHealth(v, false)), ["good", "good", "watch", "bad"]);
  assert.deepEqual([14.2, 12.6, 15.2, 15.6, 12].map((v) => batteryHealth(v, true)), ["good", "watch", "watch", "bad", "bad"]);
});
