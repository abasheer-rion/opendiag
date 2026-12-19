import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DiagClient,
  Elm327Transport,
  IsoTpError,
  Reassembler,
  SimElm,
  TimeoutError,
  decodeStMin,
  demoVehicle,
  nextSendStep,
  parseElmResponse,
  parseFlowControl,
  profileAdapter,
  readOnly,
  scanModules,
  segment,
  splitElmResponses,
  toHex,
  fromHex,
} from "../src/index.ts";

const VIN = "WBA00000000000001";
const open = async (q = {}, retries = 2) => {
  const sim = new SimElm(demoVehicle(), q);
  const t = new Elm327Transport(sim, { sleep: async () => {}, retries });
  await t.open();
  return { sim, t, c: new DiagClient(readOnly(t)) };
};

// ISO-TP

test("ISO-TP: separation time decoding, reserved values use the slowest gap", () => {
  assert.equal(decodeStMin(0), 0);
  assert.equal(decodeStMin(20), 20);
  assert.equal(decodeStMin(0x7f), 127);
  assert.equal(decodeStMin(0xf1), 0.1);
  assert.equal(decodeStMin(0xf9), 0.9);
  assert.equal(decodeStMin(0x80), 127);
  assert.equal(decodeStMin(0xfa), 127);
});

test("ISO-TP: flow control parsing and the sender's next step", () => {
  const fc = parseFlowControl(Uint8Array.of(0x30, 4, 0xf5));
  assert.deepEqual(fc, { status: "continue", blockSize: 4, stMinMs: 0.5 });
  assert.deepEqual(nextSendStep(fc, 10), { action: "send", count: 4, gapMs: 0.5 });
  assert.deepEqual(nextSendStep(fc, 3), { action: "send", count: 3, gapMs: 0.5 });
  assert.deepEqual(nextSendStep(parseFlowControl(Uint8Array.of(0x30, 0, 0)), 9), { action: "send", count: 9, gapMs: 0 });
  const wait = parseFlowControl(Uint8Array.of(0x31, 0, 0));
  assert.deepEqual(nextSendStep(wait, 5, 9), { action: "wait" });
  assert.throws(() => nextSendStep(wait, 5, 10), IsoTpError);
  assert.throws(() => nextSendStep(parseFlowControl(Uint8Array.of(0x32, 0, 0)), 5), /overflow/);
  assert.throws(() => parseFlowControl(Uint8Array.of(0x33, 0, 0)), /reserved/);
  assert.throws(() => parseFlowControl(Uint8Array.of(0x21, 0, 0)), /not a flow control/);
});

test("ISO-TP: receiver rejects bad first frames and restarts on a new one", () => {
  const r = new Reassembler();
  assert.throws(() => r.feed(Uint8Array.of(0x10, 0x05, 1, 2, 3, 4, 5, 6)), /should have been a single frame/);
  assert.throws(() => r.feed(Uint8Array.of(0x10, 0x20, 1, 2)), /shorter than 8/);
  const payload = Uint8Array.from({ length: 20 }, (_, i) => i);
  const frames = segment(payload);
  r.feed(frames[0] as Uint8Array);
  r.feed(frames[1] as Uint8Array);
  // The sender starts over: the half message is dropped, not mixed in.
  let out;
  for (const f of frames) out = r.feed(f);
  assert.deepEqual(Array.from(out?.payload ?? []), Array.from(payload));
});

test("ISO-TP: a stalled half message is noticed and can be dropped", () => {
  const r = new Reassembler();
  const frames = segment(new Uint8Array(30));
  r.feed(frames[0] as Uint8Array, 100);
  assert.equal(r.receiving, true);
  assert.equal(r.stalled(900), false);
  assert.equal(r.stalled(1200), true);
  r.abort();
  assert.equal(r.receiving, false);
  assert.equal(r.stalled(9999), false);
});

// ELM327

test("ELM327 output: a pending line before the real answer is skipped", () => {
  const lines = ["7F2278", "62F190" + toHex(new TextEncoder().encode(VIN), "")];
  assert.equal(splitElmResponses(lines).length, 2);
  assert.equal(parseElmResponse(lines)[0], 0x62);
  assert.deepEqual(Array.from(parseElmResponse(["7F2278"])), [0x7f, 0x22, 0x78]);
  assert.deepEqual(Array.from(parseElmResponse(["7F 22 78", "014", "0: 62 F1 90 57 42 41", "1: 30 30 30 30 30 30 30"]).subarray(0, 3)), [0x62, 0xf1, 0x90]);
});

test("ELM327: reads survive 'response pending' lines in front of the answer", async () => {
  const { c } = await open({ pendingLines: 2 });
  assert.equal(await c.readVinObd(0x7e0), VIN);
});

test("ELM327: a module that only says 'pending' is asked again a bounded number of times", async () => {
  const a = await open({ pendingOnly: 2 });
  assert.equal(await a.c.readVinObd(0x7e0), VIN);
  const b = await open({ pendingOnly: 99 }, 2);
  await assert.rejects(() => b.c.readVinObd(0x7e0), (e: unknown) => e instanceof TimeoutError && /gave up after 3 tries/.test((e as Error).message));
  assert.equal(b.sim.log.filter((l) => l === "0902").length, 3);
});

test("ELM327: a write is never sent twice, even when the adapter says pending or busy", async () => {
  for (const q of [{ pendingOnly: 5 }, { errorFirst: { count: 5, text: "BUS BUSY" } }]) {
    const sim = new SimElm(demoVehicle(), q);
    const t = new Elm327Transport(sim, { sleep: async () => {} });
    await t.open();
    await assert.rejects(() => t.request(0x7e0, fromHex("2E F1 90 01")));
    assert.equal(sim.log.filter((l) => l === "2EF19001").length, 1);
  }
});

test("ELM327: a busy adapter on a read is retried, then gives up with the adapter's words", async () => {
  const ok = await open({ errorFirst: { count: 2, text: "BUFFER FULL" } });
  assert.equal(await ok.c.readVinObd(0x7e0), VIN);
  const bad = await open({ errorFirst: { count: 9, text: "CAN ERROR" } });
  await assert.rejects(() => bad.c.readVinObd(0x7e0), /adapter error: CAN ERROR/);
  assert.equal(bad.sim.log.filter((l) => l === "0902").length, 3);
});

test("ELM327: after the adapter resets itself (LV RESET) a read is not retried and the target module and wait are set again", async () => {
  const { sim, t } = await open({ errorFirst: { count: 1, text: "LV RESET" } });
  await assert.rejects(() => t.request(0x7e0, fromHex("09 02")), /adapter error: LV RESET/);
  assert.equal(sim.log.filter((l) => l === "0902").length, 1, "not sent again into a module the adapter forgot");
  const sh = sim.log.filter((l) => l.startsWith("ATSH")).length;
  const st = sim.log.filter((l) => l.startsWith("ATST")).length;
  await t.request(0x7e0, fromHex("09 02"));
  assert.equal(sim.log.filter((l) => l.startsWith("ATSH")).length, sh + 1);
  assert.equal(sim.log.filter((l) => l.startsWith("ATST")).length, st + 1);
});

test("ELM327: the adapter's own wait follows the request timeout and is only set when it changes", async () => {
  const { sim, t } = await open();
  await t.request(0x7e0, fromHex("3E 00"), 300);
  await t.request(0x7e0, fromHex("3E 00"), 300);
  await t.request(0x7e0, fromHex("3E 00"), 800);
  await t.request(0x7e0, fromHex("3E 00"), 2000);
  await t.request(0x7e0, fromHex("3E 00"), 60_000);
  assert.deepEqual(sim.log.filter((l) => l.startsWith("ATST")), ["ATST43", "ATSTB4", "ATSTFF"]);
});

test("adapter profile: clone hints and plain-language warnings", () => {
  assert.equal(profileAdapter("ELM327 v1.5", "OBDII to RS232 Interpreter").suspectedClone, true);
  assert.equal(profileAdapter("ELM327 v1.4b", "?").suspectedClone, true);
  const good = profileAdapter("ELM327 v1.4b", "OBDII to RS232 Interpreter");
  assert.equal(good.suspectedClone, false);
  assert.deepEqual(good.warnings, []);
  assert.equal(profileAdapter("STN2120 v5.6.19").family, "stn");
  assert.equal(profileAdapter("STN2120 v5.6.19", "?").suspectedClone, false);
  const u = profileAdapter("");
  assert.equal(u.family, "unknown");
  assert.equal(u.warnings.length, 1);
});

test("ELM327: open() fills in the profile and survives an adapter that rejects AT@1", async () => {
  const a = await open({ banner: "ELM327 v1.5" });
  assert.equal(a.t.profile.suspectedClone, true);
  assert.match(a.t.profile.warnings.join(" "), /clone/);
  const b = await open({ banner: "ELM327 v2.1", description: "?" });
  assert.equal(b.t.profile.suspectedClone, true);
  const g = await open({ banner: "ELM327 v1.4b" });
  assert.equal(g.t.profile.suspectedClone, false);
});

test("scan over a slow ELM327 finds the same modules", async () => {
  const { c } = await open({ pendingLines: 1 });
  const r = await scanModules(c, [0x7e0, 0x7e1], { timeoutMs: 300 });
  assert.deepEqual(r.alive, [0x7e0]);
});
