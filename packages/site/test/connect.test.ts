import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readPending, vinMaker } from "../src/coder/connect/record.ts";
import { ConnectError, readFromCar, type Failure, type Opener, type Port, type Stage } from "../src/coder/connect/session.ts";

const VIN = "WBA3B3C56EF000001";
const hex = (s: string) => [...s].map((c) => c.charCodeAt(0).toString(16).toUpperCase()).join("");
const vinReply = () => {
  const h = "490201" + hex(VIN);
  return `014\r0:${h.slice(0, 12)}\r1:${h.slice(12, 26)}\r2:${h.slice(26)}`;
};
const REPLIES: Record<string, string> = { ATZ: "ELM327 v1.5", "0100": "4100BE3FA813", "0902": vinReply(), "03": "4302013300D1", "07": "4700" };

/** `null` never answers; "UNPLUG" drops the link instead of answering. */
function fake(over: Record<string, string | null> = {}) {
  const sent: string[] = [];
  const state = { closed: false };
  const replies: Record<string, string | null> = { ...REPLIES, ...over };
  const opener: Opener = async () => {
    let data: (c: string) => void = () => {};
    let lost: () => void = () => {};
    state.closed = false;
    const port: Port = {
      write(d) {
        const cmd = d.replace("\r", "");
        sent.push(cmd);
        const r = cmd in replies ? replies[cmd] : "OK";
        if (r === null || r === undefined) return;
        queueMicrotask(() => (r === "UNPLUG" ? lost() : data(`${r}\r\r>`)));
      },
      onData: (cb) => void (data = cb),
      onClose: (cb) => void (lost = cb),
      close: () => void (state.closed = true),
    };
    return port;
  };
  return { opener, sent, state };
}
const fails = (p: Promise<unknown>, kind: Failure) => assert.rejects(p, (e) => e instanceof ConnectError && e.kind === kind);

test("connect: reads the VIN and code counts, sends only reads, releases the port", async () => {
  const car = fake();
  const stages: Stage[] = [];
  assert.deepEqual(await readFromCar([car.opener], { onStage: (s) => stages.push(s) }), { vin: VIN, stored: 2, pending: 0 });
  assert.deepEqual(stages, ["adapter", "car", "vin", "codes"]);
  assert.ok(car.state.closed);
  for (const c of car.sent) assert.match(c, /^(AT(Z|E0|L0|S0|H0|CAF1|SP0|SH[0-9A-F]{3}|ST[0-9A-F]{2}|@1)|0100|0902|03|07)$/);
});

test("connect: an engine computer that says nothing is not counted as none", async () => {
  const r = await readFromCar([fake({ "03": "NO DATA", "07": "7F0711" }).opener]);
  assert.deepEqual([r.stored, r.pending], [null, null]);
});

test("connect: each failure is named and the port is released", async () => {
  const cases: [Record<string, string | null>, Failure][] = [
    [{ ATZ: "?" }, "no-adapter"],
    [{ "0100": "UNABLE TO CONNECT" }, "car-off"],
    [{ "0100": "NO DATA" }, "car-off"],
    [{ "0902": "NO DATA" }, "no-vin"],
    [{ "0902": "7F0912" }, "no-vin"],
    [{ "0902": "UNPLUG" }, "unplugged"],
    [{ "03": "UNPLUG" }, "unplugged"],
  ];
  for (const [over, kind] of cases) {
    const car = fake(over);
    await fails(readFromCar([car.opener]), kind);
    assert.ok(car.state.closed, kind);
  }
});

test("connect: a silent speed is skipped for the next one", async () => {
  const wrong = fake({ ATZ: "" });
  const right = fake();
  assert.equal((await readFromCar([wrong.opener, right.opener])).vin, VIN);
  assert.ok(wrong.state.closed && right.state.closed);
});

test("connect: cancel stops a waiting read at once and releases the port", async () => {
  const car = fake({ "0902": null });
  const control = new AbortController();
  const p = readFromCar([car.opener], { signal: control.signal, onStage: (s) => s === "vin" && setTimeout(() => control.abort(), 5) });
  await fails(p, "cancelled");
  assert.ok(car.state.closed);
});

test("connect: a port that never opens times out, and one that turns up late is closed", async () => {
  const car = fake();
  await fails(readFromCar([() => new Promise((done) => setTimeout(() => void car.opener().then(done), 20))], { openMs: 5 }), "open");
  car.state.closed = false;
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(car.state.closed);
  assert.deepEqual(car.sent, []);
});

test("connect: only a saved car with the VIN that was read can be finished later", () => {
  const car = { id: "a", code: "F30", model: "320i", year: 2014, fuel: "petrol", tune: "unsure", vin: VIN } as const;
  const raw = JSON.stringify({ carId: "a", vin: VIN, at: 1, stored: 0, pending: null });
  assert.equal(readPending(raw, [car], 1)?.carId, "a");
  assert.equal(readPending(raw, [car], 1 + 61 * 60 * 1000), undefined, "an old reading is not good any more");
  assert.equal(readPending(raw, [{ ...car, vin: "WBA3B3C56EF000002" }], 1), undefined);
  assert.equal(readPending(raw, [], 1), undefined);
  assert.equal(readPending("{nope", [car]), undefined);
  assert.equal(vinMaker(VIN).kind, "bmw");
  assert.equal(vinMaker("WDB3B3C56EF000001").kind, "other");
  assert.equal(vinMaker("ZZZ3B3C56EF000001").kind, "unknown");
});

test("connect: the headers let this site, and only this site, use serial and Bluetooth", () => {
  const h = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
  assert.match(h, /bluetooth=\(self\), serial=\(self\)/);
  assert.match(h, /camera=\(\), microphone=\(\), geolocation=\(\)/);
});
