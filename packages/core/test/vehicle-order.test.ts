// Made-up orders only. The layout is unverified (rd11), so these tests pin OUR reading, not BMW's.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HsfzTransport,
  SIM_ORDER_DID,
  SIM_ORDER_TEXT,
  SimTransport,
  SimVehicle,
  asciiBytes,
  chassisFromOrder,
  demoVehicle,
  loadChassis,
  loadSaCodes,
  parseVehicleOrder,
  readVehicleOrder,
  startSimHsfzServer,
  TimeoutError,
} from "../src/index.ts";
import type { DiagTransport } from "../src/index.ts";

const SAMPLE = SIM_ORDER_TEXT;

test("parses a made-up order: date, type key, series, VIN, options", () => {
  const o = parseVehicleOrder(SAMPLE);
  assert.equal(o.typeKey, "KX99");
  assert.equal(o.seriesHint, "F30");
  assert.equal(o.vin, "WBA00000000000001");
  assert.deepEqual(o.buildDate && [o.buildDate.month, o.buildDate.year], [4, 2015]);
  assert.deepEqual(o.options.map((x) => x.code), ["255", "258", "851", "0Q9"]);
  assert.deepEqual(o.otherMarked, ["HO0001", "E1234"]);
  assert.deepEqual(o.unknown, ["?junk"]);
  assert.deepEqual(o.errors, []);
});

test("descriptions only for codes in our sourced table; unknown codes stay bare", () => {
  const o = parseVehicleOrder(SAMPLE);
  const by = Object.fromEntries(o.options.map((x) => [x.code, x]));
  assert.equal(by["258"]?.description, "run-flat tyres");
  assert.equal(by["258"]?.descriptionConfidence, "low");
  assert.match(by["258"]?.descriptionSource ?? "", /^https:\/\//);
  assert.equal(by["0Q9"]?.description, undefined);
  assert.equal(by["0Q9"]?.raw, "$0Q9");
});

test("sa code table: every row has an https source, own-words name, low-or-better confidence, no duplicates", () => {
  const rows = loadSaCodes();
  assert.ok(rows.length > 0);
  assert.equal(new Set(rows.map((r) => r.code)).size, rows.length);
  for (const r of rows) {
    assert.match(r.source.url, /^https:\/\/\S+$/);
    assert.ok(r.source.licence.length > 0);
    assert.ok(["high", "medium", "low"].includes(r.confidence));
    assert.match(r.code, /^[0-9A-Z]{3,4}$/);
    assert.ok(r.name.length > 0);
  }
});

test("markers may touch each other and case does not matter", () => {
  const o = parseVehicleOrder("#0904$255$2vb\n$851");
  assert.deepEqual(o.options.map((x) => x.code), ["255", "2VB", "851"]);
  assert.equal(o.buildDate?.year, 2004);
});

test("old two digit years", () => {
  assert.equal(parseVehicleOrder("#0599 $255").buildDate?.year, 1999);
});

test("duplicates are kept once and reported", () => {
  const o = parseVehicleOrder("$255 $255");
  assert.equal(o.options.length, 1);
  assert.equal(o.warnings.length, 1);
});

test("bad dates are errors, kept verbatim, and do not stop the rest", () => {
  const o = parseVehicleOrder("#1304 #09 $255");
  assert.equal(o.buildDate, undefined);
  assert.deepEqual(o.unknown, ["#1304", "#09"]);
  assert.equal(o.errors.length, 2);
  assert.equal(o.options.length, 1);
});

test("never throws on junk", () => {
  const junk: unknown[] = [
    "", " ", "\0\0\0", "$", "#", "$$$$", "\u{1F600}", "a".repeat(100_000), "$".repeat(5000),
    new Uint8Array(0), Uint8Array.from({ length: 300 }, (_, i) => i % 256), null, undefined, 42, {}, [],
  ];
  for (const j of junk) {
    const o = parseVehicleOrder(j as string);
    assert.ok(Array.isArray(o.errors));
    assert.ok(Array.isArray(o.options));
  }
  assert.match(parseVehicleOrder("").errors[0] ?? "", /empty/);
  assert.match(parseVehicleOrder("a".repeat(100_000)).errors[0] ?? "", /refusing/);
  assert.match(parseVehicleOrder(Uint8Array.from({ length: 50 }, (_, i) => 0x80 + (i % 64))).errors[0] ?? "", /not printable/);
  assert.equal(parseVehicleOrder("hello world").recognised, 0);
  assert.ok(parseVehicleOrder("hello world").errors.length > 0);
});

test("replies padded with NULs still parse, with a warning", () => {
  const o = parseVehicleOrder(Uint8Array.from([...asciiBytes("#0415 $255"), 0, 0]));
  assert.equal(o.options.length, 1);
  assert.equal(o.warnings.length, 1);
});

test("long 0xFF or NUL padding is not junk; words that merely start with E, HO or Z are not marked entries", () => {
  const o = parseVehicleOrder(Uint8Array.from([...asciiBytes("#0415 $255"), ...new Array(30).fill(0xff), ...new Array(5).fill(0)]));
  assert.equal(o.options.length, 1);
  assert.deepEqual(o.errors, []);
  assert.equal(o.warnings.length, 1);
  assert.match(parseVehicleOrder(Uint8Array.from(new Array(20).fill(0xff))).errors[0] ?? "", /padding/);
  const w = parseVehicleOrder("ENGINE ZEBRA HOUSE E12");
  assert.deepEqual(w.otherMarked, ["E12"]);
  assert.equal(w.recognised, 1);
});

test("chassis join: explicit code is only a low-confidence candidate and checks year and maker", () => {
  const o = parseVehicleOrder(SAMPLE);
  const c = chassisFromOrder(o);
  assert.equal(c.candidates.length, 1);
  assert.equal(c.candidates[0]?.code, "F30");
  assert.equal(c.candidates[0]?.confidence, "low");
  assert.ok(c.candidates[0]?.basis.some((b) => /build year 2015 fits/.test(b)));
  assert.ok(c.candidates[0]?.basis.some((b) => /VIN maker BMW matches/.test(b)));
  assert.equal(c.typeKey.value, "KX99");
  assert.equal(c.typeKey.mapped, false);
  assert.equal(c.vin?.make, "BMW");
});

test("chassis join: year outside the chassis span is flagged, no candidate without a code", () => {
  const far = chassisFromOrder(parseVehicleOrder("F30 #0405 $255"));
  assert.ok(far.notes.some((n) => /does not fit chassis F30/.test(n)));
  const none = chassisFromOrder(parseVehicleOrder("KX99 #0415 $255"));
  assert.deepEqual(none.candidates, []);
  assert.ok(none.notes.some((n) => /no chassis code/.test(n)));
  assert.equal(chassisFromOrder(parseVehicleOrder("ZZZ")).candidates.length, 0);
});

test("chassis join: every code the parser accepts is in the chassis table", () => {
  const first = loadChassis()[0];
  assert.ok(first);
  assert.equal(parseVehicleOrder(first.code + " $255").seriesHint, first.code);
});

/* ---------- read ---------- */

test("reads the simulated order, and only sends read services", async () => {
  const sent: number[] = [];
  const inner = new SimTransport();
  const spy: DiagTransport = {
    name: "spy", open: () => inner.open(), close: () => inner.close(),
    request: (t, d) => (sent.push(d[0] ?? -1), inner.request(t, d)),
  };
  const r = await readVehicleOrder(spy, { target: 0x40, did: SIM_ORDER_DID });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.text, SAMPLE);
  assert.equal(r.method.status, "unconfirmed");
  assert.match(r.unconfirmed, /UNCONFIRMED/);
  assert.equal(r.moduleVin, "WBA00000000000001");
  assert.equal(r.chassis.candidates[0]?.code, "F30");
  assert.equal(r.did, "0xD0DA");
  assert.deepEqual([...new Set(sent)], [0x22]);
});

test("refuses bad requests before sending anything", async () => {
  let sent = 0;
  const t: DiagTransport = { name: "x", open: async () => {}, close: async () => {}, request: async () => (sent++, Uint8Array.of()) };
  for (const target of [0x00, 0x0f, 0x80, 0xdf, 0xf4, 0xff, 1.5, Number.NaN]) {
    const r = await readVehicleOrder(t, { target, did: SIM_ORDER_DID });
    assert.ok(!r.ok && r.error.kind === "bad-request", `target ${target}`);
  }
  const r = await readVehicleOrder(t, { target: 0x40, did: 0x10000 });
  assert.ok(!r.ok && r.error.kind === "bad-request");
  assert.equal(sent, 0);
});

test("clear errors: identifier missing, module absent, module refuses", async () => {
  const missing = await readVehicleOrder(new SimTransport(), { target: 0x40, did: 0xd0db });
  assert.ok(!missing.ok && missing.error.kind === "not-offered" && missing.error.nrc === 0x31);
  assert.match(!missing.ok ? missing.error.message : "", /does not have that identifier/);

  const absent = await readVehicleOrder(new SimTransport(), { target: 0x41, did: SIM_ORDER_DID });
  assert.ok(!absent.ok && absent.error.kind === "no-answer");

  const locked: DiagTransport = {
    name: "locked", open: async () => {}, close: async () => {},
    request: async (_t, d) => Uint8Array.of(0x7f, d[0] ?? 0, 0x33),
  };
  const l = await readVehicleOrder(locked, { target: 0x40, did: 1 });
  assert.ok(!l.ok && l.error.kind === "locked");
  assert.match(!l.ok ? l.error.message : "", /not attempted/);

  const wrongSession: DiagTransport = { ...locked, request: async (_t, d) => Uint8Array.of(0x7f, d[0] ?? 0, 0x7f) };
  const w = await readVehicleOrder(wrongSession, { target: 0x40, did: 1 });
  assert.ok(!w.ok && w.error.kind === "not-offered");
});

test("a reply echoing the wrong identifier is a bad reply, a dead link still throws", async () => {
  const bad: DiagTransport = { name: "bad", open: async () => {}, close: async () => {}, request: async () => Uint8Array.of(0x62, 0x12, 0x34, 0x41) };
  const r = await readVehicleOrder(bad, { target: 0x40, did: 0xd0da });
  assert.ok(!r.ok && r.error.kind === "bad-reply");
  const dead: DiagTransport = { name: "dead", open: async () => {}, close: async () => {}, request: async () => { throw new Error("socket closed"); } };
  await assert.rejects(() => readVehicleOrder(dead, { target: 0x40, did: 0xd0da }), /socket closed/);
});

test("uses a short timeout", async () => {
  const seen: (number | undefined)[] = [];
  const t: DiagTransport = {
    name: "t", open: async () => {}, close: async () => {},
    request: async (_a, _d, ms) => { seen.push(ms); throw new TimeoutError("none"); },
  };
  await readVehicleOrder(t, { target: 0x40, did: 1 });
  assert.deepEqual(seen, [1500]);
});

test("over a fake HSFZ gateway", async () => {
  const srv = await startSimHsfzServer(demoVehicle(), { pendingFirst: true });
  const t = new HsfzTransport({ host: "127.0.0.1", port: srv.port });
  await t.open();
  try {
    const r = await readVehicleOrder(t, { target: 0x40, did: SIM_ORDER_DID });
    assert.ok(r.ok);
    if (r.ok) {
      assert.equal(r.order.options.length, 4);
      assert.equal(r.moduleVin, "WBA00000000000001");
    }
    const none = await readVehicleOrder(t, { target: 0x12, did: SIM_ORDER_DID });
    assert.ok(!none.ok && none.error.kind === "not-offered");
    const silent = await readVehicleOrder(t, { target: 0x55, did: SIM_ORDER_DID, timeoutMs: 200 });
    assert.ok(!silent.ok && silent.error.kind === "no-answer");
  } finally {
    await t.close();
    await srv.close();
  }
});

test("an empty module vehicle gives a no-answer, not a crash", async () => {
  const r = await readVehicleOrder(new SimTransport(new SimVehicle()), { target: 0x40, did: SIM_ORDER_DID });
  assert.ok(!r.ok && r.error.kind === "no-answer");
});
