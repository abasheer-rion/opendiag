import { test } from "node:test";
import assert from "node:assert/strict";
import { MIN_VOLTS } from "../src/pro/checks.ts";
import { LIMITS } from "../src/pro/checks-lib.ts";
import { ARM_TTL_MS, KEEP_ALIVE_MS, RESTORE_TTL_MS, WRITE_GAP_MS } from "../src/pro/safe-link.ts";
import { CEILING_SERVICES } from "../src/pro/ceiling.ts";

// Pins the numbers that guard a write. They are guesses until a real car has run them (first-car protocol stage 4), so these
// tests only stop them being loosened by accident: raising a number here needs a reviewed change to this file as well.

test("[SR-032] the battery floor is at least 12.5 V and the sag limit at most 0.5 V, in both places they are used", () => {
  assert.ok(MIN_VOLTS >= 12.5, `floor ${MIN_VOLTS}`);
  assert.ok(LIMITS.minVolts >= 12.5, `limit ${LIMITS.minVolts}`);
  assert.equal(LIMITS.minVolts, MIN_VOLTS, "two different floors");
  assert.ok(LIMITS.sagVolts > 0 && LIMITS.sagVolts <= 0.5, `sag ${LIMITS.sagVolts}`);
});

test("[SR-017] the write time limit, the put-back time and the settle gap are not longer or shorter than reviewed", () => {
  assert.ok(ARM_TTL_MS <= 120_000, "writing may stay armed at most 2 minutes");
  assert.ok(RESTORE_TTL_MS <= 600_000, "the put-back may run at most 10 minutes");
  assert.ok(WRITE_GAP_MS >= 300, "a gap of at least 300 ms after each write");
});

test("[SR-088] the keep-alive is sent at least twice per session timeout", () => {
  assert.ok(KEEP_ALIVE_MS * 2 <= LIMITS.s3Ms, `${KEEP_ALIVE_MS} ms against ${LIMITS.s3Ms} ms`);
  assert.ok(LIMITS.keepaliveMs * 2 <= LIMITS.s3Ms);
});

test("[SR-001] the services the ceiling can ever pass are exactly the reviewed thirteen", () => {
  assert.deepEqual([...CEILING_SERVICES.keys()].sort((a, b) => a - b), [0x01, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x10, 0x14, 0x19, 0x22, 0x27, 0x2e, 0x3e]);
});
