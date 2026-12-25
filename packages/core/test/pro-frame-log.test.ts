import { test } from "node:test";
import assert from "node:assert/strict";
import { FrameLog, GENESIS, GuardedLink, MAX_SHOWN, SafeLink, decodeFrame, shapeFrame, verifyChain } from "../src/pro/index.ts";
import type { FrameEntry } from "../src/pro/index.ts";
import { TimeoutError } from "../src/util.ts";
import type { DiagTransport } from "../src/transport.ts";

const T = 0x40;
const log = (cap?: number) => {
  let t = 1_000;
  return new FrameLog({ wall: () => t++, ...(cap ? { cap } : {}) });
};
const b = (...n: number[]) => Uint8Array.from(n);

/* ----------------------------------------------------------------- redaction */

test("[SR-093] redaction: the data of an unlock request and its answer never reaches the log", () => {
  const l = log();
  const seed = [0xde, 0xad, 0xbe, 0xef];
  const key = [0x12, 0x34, 0x56, 0x78];
  l.tx(T, b(0x27, 0x01), false);
  l.rx(T, b(0x67, 0x01, ...seed), 3);
  l.tx(T, b(0x27, 0x02, ...key), true);
  l.rx(T, b(0x67, 0x02), 3);
  const all = l.all();
  const dump = JSON.stringify(all).toUpperCase();
  for (const hidden of ["DE AD", "DEAD", "BE EF", "BEEF", "12 34", "1234", "56 78", "5678"]) assert.ok(!dump.includes(hidden), `${hidden} leaked`);
  assert.equal(all[1]!.hex.startsWith("67 01"), true, "service and sub-function stay, so the exchange can be followed");
  assert.equal(all[1]!.hidden, 4);
  assert.equal(all[2]!.hidden, 4);
  assert.equal(all[0]!.hidden, 0, "a request for a seed has no data to hide");
});

test("redaction: authentication data goes too, and a refusal of an unlock keeps its code", () => {
  assert.equal(shapeFrame(b(0x29, 0x01, 0xaa, 0xbb)).hidden, 2);
  assert.equal(shapeFrame(b(0x69, 0x01, 0xaa)).hidden, 1);
  assert.deepEqual(shapeFrame(b(0x7f, 0x27, 0x35)), { hex: "7F 27 35", hidden: 0 });
  assert.match(decodeFrame("rx", b(0x7f, 0x27, 0x35)), /invalidKey 0x35/);
});

test("redaction: other frames are shown whole, and one longer than the bound is cut with a count", () => {
  assert.equal(shapeFrame(b(0x22, 0xf1, 0x90)).hex, "22 F1 90");
  const long = shapeFrame(new Uint8Array(MAX_SHOWN + 10).fill(0xab));
  assert.match(long.hex, /…\+10$/);
  assert.equal(long.hex.split(" ").length, MAX_SHOWN + 1);
});

test("the error text kept for a failed frame is short and plain, whatever was passed in", () => {
  const l = log();
  l.err(T, "x".repeat(500) + "\n\nsecret");
  assert.ok(l.all()[0]!.decode.length <= 80);
  assert.ok(!l.all()[0]!.decode.includes("\n"));
});

/* ----------------------------------------------------------------- hash chain */

test("chain: an untouched log verifies, and each entry names the one before it", () => {
  const l = log();
  for (let i = 0; i < 20; i++) l.tx(T, b(0x22, 0xf1, i), false);
  const e = l.all();
  assert.equal(e[0]!.prev, GENESIS);
  for (let i = 1; i < e.length; i++) assert.equal(e[i]!.prev, e[i - 1]!.hash);
  assert.deepEqual(l.verify(), { ok: true });
  assert.equal(l.head, e[e.length - 1]!.hash);
});

test("[SR-093] chain: editing, removing or reordering an entry breaks it, and says where", () => {
  const l = log();
  for (let i = 0; i < 10; i++) l.tx(T, b(0x22, 0xf1, i), false);
  const e = l.all();
  const edited = e.map((x, i) => (i === 4 ? ({ ...x, hex: "22 F1 FF" } as FrameEntry) : x));
  assert.deepEqual(verifyChain(edited), { ok: false, badSeq: e[4]!.seq });
  const removed = e.filter((_, i) => i !== 6);
  assert.deepEqual(verifyChain(removed), { ok: false, badSeq: e[7]!.seq });
  const swapped = [...e];
  [swapped[2], swapped[3]] = [swapped[3]!, swapped[2]!];
  assert.equal(verifyChain(swapped).ok, false);
  // An edit that also recomputes its own hash still breaks the next entry's link.
  const rehashed = e.map((x) => x);
  rehashed[3] = { ...e[3]!, decode: "something else" } as FrameEntry;
  assert.equal(verifyChain(rehashed).ok, false);
  // A cut at the front is only fine if the hash before it is supplied.
  assert.equal(verifyChain(e.slice(5)).ok, false);
  assert.equal(verifyChain(e.slice(5), e[4]!.hash).ok, true);
});

test("chain: an entry in the log cannot be changed in place", () => {
  const l = log();
  l.tx(T, b(0x22, 0xf1, 0x90), false);
  const e = l.all()[0]!;
  assert.throws(() => {
    (e as { hex: string }).hex = "00";
  }, TypeError);
  assert.ok(Object.isFrozen(e));
  // The list handed out is a copy: pushing to it does not touch the log.
  l.all().length = 0;
  assert.equal(l.count, 1);
});

/* ----------------------------------------------------------------- ring */

test("ring: the log never holds more than its cap, counts what fell off, and what is left still verifies", () => {
  const l = log(50);
  for (let i = 0; i < 237; i++) l.tx(T, b(0x22, 0xf1, i & 0xff), false);
  assert.equal(l.count, 50);
  assert.equal(l.dropped, 187);
  assert.equal(l.lastSeq, 237);
  assert.equal(l.all()[0]!.seq, 188);
  assert.deepEqual(l.verify(), { ok: true });
  assert.deepEqual(verifyChain(l.all(), l.start), { ok: true });
  assert.equal(verifyChain(l.all()).ok, false, "without the anchor the cut front is noticed");
});

test("ring: a bad size is refused", () => {
  for (const cap of [0, 1, -5, 1.5, NaN, 1e9]) assert.throws(() => new FrameLog({ cap }), RangeError);
});

test("since: gives what came after a position, oldest first, within a limit", () => {
  const l = log();
  for (let i = 0; i < 30; i++) l.tx(T, b(0x3e, 0x00), false);
  assert.deepEqual(l.since(25).map((e) => e.seq), [26, 27, 28, 29, 30]);
  assert.equal(l.since(0, 7).length, 7);
  assert.equal(l.since(30).length, 0);
});

/* ----------------------------------------------------------------- in the guarded link */

function car(reply: (t: number, d: Uint8Array) => Uint8Array | "timeout") {
  const sent: number[][] = [];
  const t: DiagTransport = {
    name: "simulator test",
    open: async () => {},
    close: async () => {},
    request: async (target, d) => {
      sent.push([...d]);
      const r = reply(target, d);
      if (r === "timeout") throw new TimeoutError("no answer");
      return r;
    },
  };
  return { t, sent };
}
const ok = (_t: number, d: Uint8Array) => (d[0] === 0x22 ? Uint8Array.of(0x62, d[1]!, d[2]!, 1, 2) : Uint8Array.of(d[0]! + 0x40, d[1] ?? 0));

test("guarded link: a request and its answer are both written down, with the reply time", async () => {
  const frames = log();
  let now = 0;
  const g = new GuardedLink(car(ok).t, { frames, now: () => (now += 7) });
  await g.request(T, b(0x22, 0xf1, 0x90));
  const e = frames.all();
  assert.deepEqual(e.map((x) => [x.dir, x.target, x.hex]), [["tx", T, "22 F1 90"], ["rx", T, "62 F1 90 01 02"]]);
  assert.equal(e[1]!.ms, 7);
  assert.equal(e[0]!.changes, false);
  assert.match(e[0]!.decode, /read data F190/);
  assert.match(e[1]!.decode, /yes to read data/);
});

test("guarded link: a request that changes the car is marked, and a refusal from the module is a readable line", async () => {
  const frames = log();
  const g = new GuardedLink(car(() => Uint8Array.of(0x7f, 0x2e, 0x31)).t, { frames });
  await g.request(T, b(0x2e, 0x30, 0x00, 1));
  const e = frames.all();
  assert.equal(e[0]!.changes, true);
  assert.match(e[1]!.decode, /no to write data: requestOutOfRange 0x31/);
});

test("guarded link: every attempt is logged, including the one asked again after a lost frame", async () => {
  const frames = log();
  let n = 0;
  const c = car((t, d) => {
    if (t === T && ++n === 2) return "timeout";
    return ok(t, d);
  });
  const g = new GuardedLink(c.t, { frames, sleep: async () => {}, drainMs: 0 });
  await g.request(T, b(0x22, 0xf1, 0x90)); // module has now answered once
  await g.request(T, b(0x22, 0xf1, 0x91)); // lost, then asked again
  assert.deepEqual(frames.all().map((x) => x.dir), ["tx", "rx", "tx", "err", "tx", "rx"]);
  assert.equal(c.sent.length, 3);
  assert.match(frames.all()[3]!.decode, /no answer/);
});

test("guarded link: an unlock exchange through it leaves no seed or key in the log", async () => {
  const frames = log();
  const c = car((_t, d) => (d[0] === 0x27 && d[1] === 0x01 ? Uint8Array.of(0x67, 0x01, 0xca, 0xfe, 0xba, 0xbe) : Uint8Array.of(0x67, d[1] ?? 0)));
  const g = new GuardedLink(c.t, { frames });
  await g.request(T, b(0x27, 0x01));
  await g.request(T, b(0x27, 0x02, 0x99, 0x88, 0x77, 0x66));
  const dump = JSON.stringify(frames.all()).toUpperCase();
  for (const s of ["CA FE", "CAFE", "BA BE", "99 88", "9988", "77 66"]) assert.ok(!dump.includes(s), `${s} leaked`);
  // The car still got the real bytes.
  assert.deepEqual(c.sent[1], [0x27, 0x02, 0x99, 0x88, 0x77, 0x66]);
});

test("guarded link: the log is look only, so it changes nothing about what is sent or returned", async () => {
  const plain = new GuardedLink(car(ok).t, {});
  const logged = new GuardedLink(car(ok).t, { frames: log() });
  assert.deepEqual(await logged.request(T, b(0x22, 0xf1, 0x90)), await plain.request(T, b(0x22, 0xf1, 0x90)));
  assert.equal(plain.frames, undefined);
  assert.deepEqual(Object.getOwnPropertyNames(FrameLog.prototype).filter((k) => /send|request|write|open|close|transmit/i.test(k)), []);
});

test("read-only link on top: a refused frame never reaches the log, and the log has no way to send one", async () => {
  const frames = log();
  const c = car(ok);
  const safe = new SafeLink(new GuardedLink(c.t, { frames }));
  await assert.rejects(safe.request(T, b(0x2e, 0x30, 0x00, 1)), /read-only/);
  assert.equal(c.sent.length, 0);
  assert.equal(frames.count, 0);
});
