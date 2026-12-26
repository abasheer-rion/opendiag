import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUILTIN_PROFILES, LOG_BUDGET_HZ, LOG_LIMITS, LOG_MIN_GAP_MS, LOG_UNITS, LogError, LogWriter, MemoryLogStorage, SIM_RECORDINGS, USER_PREFIX, assertReadFrame, builtinProfile, bytesNeeded, carKeyOf, checkOverrides, checkProfile,
  decodeValue, isLogPointer, parseProfileText, parseUserProfiles, peekLog, planRun, pointerOf, readFrame, readLog, runLog, runLogChecks, simRecording, toCsv, durationText, BUILTIN_IDS, checkFrame,
} from "../src/pro/index.ts";
import type { LogHeader, LogProfile, Reply, Sample, SchedDeps, StopWhy } from "../src/pro/index.ts";

/* ------------------------------------------------------------------ helpers */

const base = () => structuredClone(builtinProfile("idle-check")) as unknown as Record<string, unknown>;
const one = (over: Record<string, unknown> = {}) => ({
  schema: 1, id: "my-test", name: "Test", version: 1, description: "A test profile.", car: "Any", status: "unverified", durationS: 60, triggers: [], checks: [],
  signals: [{ id: "volt", label: "Voltage", module: 0x12, did: 0xd101, hz: 1, basis: "owner", decode: { type: "u16", endian: "big", byte: 0, scale: 0.001, offset: 0, unit: "V" } }],
  ...over,
});
const profile = (over: Record<string, unknown> = {}): LogProfile => {
  const r = checkProfile(one(over));
  assert.ok(r.ok, r.ok ? "" : r.why);
  return r.profile;
};

interface Fake {
  now: number;
  starts: number[];
  inflight: number;
  maxInflight: number;
  deps: SchedDeps;
  samples: Sample[];
  markers: string[];
}
function fake(reply: (module: number, did: number, n: number, now: number) => Reply, o: { interrupt?: (now: number) => StopWhy | undefined; allow?: SchedDeps["allow"]; full?: (n: number) => "cap" | "disk" | undefined } = {}): Fake {
  const f: Fake = { now: 0, starts: [], inflight: 0, maxInflight: 0, samples: [], markers: [], deps: undefined as unknown as SchedDeps };
  f.deps = {
    clock: () => f.now,
    sleep: async (ms) => void (f.now += ms),
    interrupt: () => o.interrupt?.(f.now),
    allow: o.allow,
    onSample: (s) => {
      f.samples.push(s);
      return o.full?.(f.samples.length);
    },
    onMarker: (_ms, t) => void f.markers.push(t),
    ask: async (m, d) => {
      f.starts.push(f.now);
      f.inflight++;
      f.maxInflight = Math.max(f.maxInflight, f.inflight);
      const r = reply(m, d, f.starts.length, f.now);
      f.now += r.ms;
      f.inflight--;
      return r;
    },
  };
  return f;
}
const ok = (v: number, ms = 20): Reply => ({ kind: "ok", ms, data: Uint8Array.from([(v >> 8) & 0xff, v & 0xff]) });

/* ------------------------------------------------------------------ profiles */

test("[SR-127] every built-in profile is valid, marked unverified, and its guesses say so", () => {
  assert.ok(BUILTIN_PROFILES.length >= 10);
  for (const p of BUILTIN_PROFILES) {
    assert.equal(p.status, "unverified", p.id);
    assert.match(p.description, /^Not read on a real car yet\./, p.id);
    for (const s of p.signals) assert.equal(s.basis, "guess", `${p.id}/${s.id}`);
    assert.ok(checkProfile(JSON.parse(JSON.stringify(p))).ok, p.id);
    assert.ok(!p.id.startsWith(USER_PREFIX));
  }
  for (const id of ["battery-voltage", "engine-speed", "temperatures", "fuel-trim", "boost", "throttle-pedal", "rail-pressure", "wheel-speeds", "idle-check", "cold-start"]) assert.ok(builtinProfile(id), id);
});

test("[SR-127] a profile cannot name a write, a routine, a session or any service: each is refused by name", () => {
  for (const k of ["service", "sid", "session", "routine", "write", "frame", "request", "bytes", "data", "hex", "command", "key", "seed", "security", "reset", "flash", "control", "actuator", "clear", "coding", "payload", "io", "Service", "SID"]) {
    const sig = { id: "volt", label: "V", module: 0x12, did: 0xd101, hz: 1, basis: "owner", decode: { type: "u8", endian: "big", byte: 0, scale: 1, offset: 0, unit: "V" }, [k]: 0x2e };
    const r = checkProfile(one({ signals: [sig] }));
    assert.equal(r.ok, false, k);
    assert.match(r.ok ? "" : r.why, /not something a profile can say/, k);
    const top = checkProfile({ ...one(), [k]: 1 });
    assert.equal(top.ok, false, `top ${k}`);
    const dec = checkProfile(one({ signals: [{ ...sig, [k]: undefined, decode: { type: "u8", endian: "big", byte: 0, scale: 1, offset: 0, unit: "V", [k]: 1 } }] }));
    assert.equal(dec.ok, false, `decode ${k}`);
  }
});

test("[SR-127] the only request a profile leads to is a 0x22 read, and the ceiling is asked again at run time", () => {
  for (const did of [0, 1, 0xd101, 0xf190, 0xffff]) {
    const f = readFrame(did);
    assert.deepEqual([...f], [0x22, did >> 8, did & 0xff]);
    assert.equal(assertReadFrame(0x12, did, f), undefined);
  }
  // A frame that is not exactly a read of that identifier is refused, whatever it is.
  for (const bad of [[0x2e, 0xd1, 0x01], [0x31, 0x01, 0x02], [0x10, 0x03], [0x22, 0xd1], [0x22, 0xd1, 0x01, 0x00], [0x27, 0x01], [0x11, 0x01], [0x34, 0, 0], []]) {
    assert.ok(assertReadFrame(0x12, 0xd101, Uint8Array.from(bad)), JSON.stringify(bad));
  }
  assert.ok(assertReadFrame(0x12, 0xd102, readFrame(0xd101)));
  // And the hard ceiling itself, with no permission to write, lets the read through and nothing else.
  assert.equal(checkFrame(0x12, readFrame(0xd101), undefined, 0).ok, true);
  assert.equal(checkFrame(0x12, Uint8Array.from([0x2e, 0xd1, 0x01, 0x00]), undefined, 0).ok, false);
});

test("[SR-127] schema fuzz: random garbage is refused or accepted whole, never half, and never throws", () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000);
  const junk = (d = 0): unknown => {
    const r = rnd();
    if (d > 3 || r < 0.3) return [null, true, false, 0, -1, 1e999, NaN, "", "x", "my-a", 0xd101, 1.5, "__proto__", "V", "u16"][Math.floor(rnd() * 15)];
    if (r < 0.5) return Array.from({ length: Math.floor(rnd() * 4) }, () => junk(d + 1));
    const o: Record<string, unknown> = {};
    for (let i = 0; i < Math.floor(rnd() * 6); i++) o[["id", "name", "signals", "decode", "hz", "module", "did", "type", "unit", "checks", "kind", "when", "triggers", "schema", "service"][Math.floor(rnd() * 15)] as string] = junk(d + 1);
    return o;
  };
  let accepted = 0;
  for (let i = 0; i < 3000; i++) {
    const v = i % 3 === 0 ? junk() : (() => { const b = one() as Record<string, unknown>; const k = Object.keys(b)[Math.floor(rnd() * Object.keys(b).length)] as string; b[k] = junk(); return b; })();
    const r = checkProfile(v);
    if (r.ok) {
      accepted++;
      assert.ok(r.profile.signals.length >= 1 && r.profile.signals.every((s) => LOG_UNITS.includes(s.decode.unit)));
    }
  }
  assert.ok(accepted < 3000);
  // Mutating single fields of a good profile.
  const bads: [string, unknown][] = [["schema", 2], ["id", "Bad Id"], ["id", ""], ["name", "x".repeat(81)], ["name", "<script>"], ["version", 0], ["status", "verified"], ["durationS", 0], ["durationS", 99999], ["signals", []], ["signals", "x"], ["triggers", [{}]], ["checks", [{}]]];
  for (const [k, v] of bads) assert.equal(checkProfile(one({ [k]: v })).ok, false, `${k}=${JSON.stringify(v)}`);
  const sig = (patch: Record<string, unknown>, dec: Record<string, unknown> = {}) => one({ signals: [{ id: "volt", label: "V", module: 0x12, did: 0xd101, hz: 1, basis: "owner", ...patch, decode: { type: "u16", endian: "big", byte: 0, scale: 1, offset: 0, unit: "V", ...dec } }] });
  for (const p of [sig({ module: 0xdf }), sig({ module: 0x100 }), sig({ module: -1 }), sig({ did: 0x10000 }), sig({ did: 1.5 }), sig({ hz: 0 }), sig({ hz: 6 }), sig({ hz: NaN }), sig({ basis: "verified" }), sig({}, { unit: "mph" }), sig({}, { unit: "V ", }), sig({}, { type: "f32" }), sig({}, { endian: "mixed" }), sig({}, { byte: 16 }), sig({}, { scale: 0 }), sig({}, { scale: 1e10 }), sig({}, { offset: Infinity }), sig({}, { min: 5, max: 1 })]) {
    assert.equal(checkProfile(p).ok, false, JSON.stringify(p).slice(0, 160));
  }
});

test("[SR-127] a profile file: size cap, bad JSON, prototype keys, the my- prefix, built-in ids and duplicates", () => {
  assert.equal(parseProfileText("x".repeat(LOG_LIMITS.maxFileBytes + 1)).ok, false);
  assert.equal(parseProfileText("{not json").ok, false);
  assert.equal(parseProfileText('{"__proto__": {"x": 1}}').ok, false);
  assert.equal(parseProfileText(JSON.stringify(one())).ok, true);
  const ids = BUILTIN_IDS;
  assert.deepEqual(parseUserProfiles(JSON.stringify(one()), ids).problems, []);
  assert.equal(parseUserProfiles(JSON.stringify(one()), ids).profiles.length, 1);
  assert.match(parseUserProfiles(JSON.stringify(one({ id: "idle-check" })), ids).problems[0] ?? "", /must start with/);
  assert.match(parseUserProfiles(JSON.stringify([one(), one()]), ids).problems[0] ?? "", /already used/);
  const mixed = parseUserProfiles(JSON.stringify([one(), one({ id: "my-bad", signals: [] })]), ids);
  assert.equal(mixed.profiles.length, 1);
  assert.equal(mixed.problems.length, 1);
  assert.equal(parseUserProfiles(JSON.stringify(Array.from({ length: 21 }, (_, i) => one({ id: `my-p${i}` }))), ids).profiles.length, 0);
  const deep = (n: number): unknown => (n === 0 ? 1 : { a: deep(n - 1) });
  assert.equal(checkProfile({ ...one(), extra: deep(12) }).ok, false);
});

test("[SR-127] a profile that reaches the scheduler is checked again, and one that names a bad frame is not asked", async () => {
  const p = profile();
  const mangled: LogProfile = { ...p, signals: [{ ...p.signals[0]!, did: 0x12345 }] };
  const f = fake(() => ok(13000));
  const r = await runLog(mangled, f.deps, { durationS: 5 });
  assert.equal(r.stop, "blocked");
  assert.equal(f.starts.length, 0);
});

/* ------------------------------------------------------------------ decode */

test("[SR-130] decode: scale, offset, signedness and byte order, with the unit from the profile", () => {
  const d = (type: string, endian: string, byte: number, scale: number, offset: number): import("../src/pro/index.ts").Decode => ({ type, endian, byte, scale, offset, unit: "V" }) as never;
  assert.deepEqual(decodeValue(d("u16", "big", 0, 0.001, 0), Uint8Array.from([0x32, 0xc8])), { ok: true, raw: 13000, value: 13, implausible: false });
  assert.deepEqual(decodeValue(d("u16", "little", 0, 0.001, 0), Uint8Array.from([0xc8, 0x32])), { ok: true, raw: 13000, value: 13, implausible: false });
  assert.equal((decodeValue(d("i16", "big", 0, 0.01, 0), Uint8Array.from([0xff, 0x38])) as { value: number }).value, -2);
  assert.equal((decodeValue(d("i8", "big", 0, 1, 0), Uint8Array.from([0x80])) as { value: number }).value, -128);
  assert.equal((decodeValue(d("u8", "big", 0, 1, -40), Uint8Array.from([0x80])) as { value: number }).value, 88);
  assert.equal((decodeValue(d("u8", "big", 2, 1, 0), Uint8Array.from([9, 9, 7])) as { value: number }).value, 7);
  assert.equal((decodeValue(d("u32", "big", 0, 1, 0), Uint8Array.from([0xff, 0xff, 0xff, 0xff])) as { value: number }).value, 4294967295);
  assert.equal((decodeValue(d("i32", "little", 0, 1, 0), Uint8Array.from([0xff, 0xff, 0xff, 0xff])) as { value: number }).value, -1);
  assert.deepEqual(decodeValue(d("u16", "big", 1, 1, 0), Uint8Array.from([1, 2])), { ok: false, why: "short" });
  assert.deepEqual(decodeValue(d("u16", "big", 0, 1, 0), Uint8Array.from([])), { ok: false, why: "short" });
  const plaus = { ...d("u8", "big", 0, 1, 0), min: 10, max: 20 };
  assert.equal((decodeValue(plaus, Uint8Array.from([25])) as { implausible: boolean }).implausible, true);
  assert.equal((decodeValue(plaus, Uint8Array.from([15])) as { implausible: boolean }).implausible, false);
  assert.equal(bytesNeeded(d("u32", "big", 3, 1, 0)), 7);
});

/* ------------------------------------------------------------------ scheduler */

test("[SR-128] the plan: a profile asking for more than the budget is slowed to fit, and a skipped signal is said", () => {
  const p = builtinProfile("idle-check")!;
  const pl = planRun(p, undefined);
  assert.ok(pl.plan.reduce((n, x) => n + x.plannedHz, 0) <= LOG_BUDGET_HZ + 1e-6);
  const heavy = profile({ signals: Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, label: `S ${i}`, module: 0x12, did: 0xd100 + i, hz: 5, basis: "owner", decode: { type: "u8", endian: "big", byte: 0, scale: 1, offset: 0, unit: "V" } })) });
  const hp = planRun(heavy, undefined);
  const total = hp.plan.reduce((n, x) => n + x.plannedHz, 0);
  assert.ok(total <= LOG_BUDGET_HZ + 0.02, String(total));
  assert.ok(hp.plan.every((x) => x.plannedHz < x.requestedHz));
  const skip = planRun(p, (s) => (s.module === 0x29 ? "protected" : undefined));
  assert.equal(skip.plan.filter((x) => x.skipped).length, 0);
  const w = planRun(builtinProfile("wheel-speeds")!, (s) => (s.module === 0x29 ? "protected" : undefined));
  assert.equal(w.plan.every((x) => x.skipped === "protected" && x.plannedHz === 0), true);
  // The minimum gap and budget can be tightened, never loosened past the code's own limits.
  assert.equal(planRun(p, undefined, { minGapMs: 1, budgetHz: 1000 }).gapMs, LOG_MIN_GAP_MS);
  assert.ok(planRun(p, undefined, { budgetHz: 1000 }).budgetHz <= 1000 / LOG_MIN_GAP_MS);
});

test("[SR-128] budget property: over many random profiles and answer patterns, one request at a time, never closer than the gap, never over the budget", async () => {
  let seed = 99;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
  for (let run = 0; run < 60; run++) {
    const n = 1 + Math.floor(rnd() * 12);
    const p = profile({ durationS: 30, signals: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, label: `S ${i}`, module: 0x12, did: 0xd100 + i, hz: 0.05 + rnd() * 4.95, basis: "owner", decode: { type: "u16", endian: "big", byte: 0, scale: 1, offset: 0, unit: "V" } })) });
    const lat = 1 + rnd() * 120;
    const f = fake(() => (rnd() < 0.03 ? { kind: "timeout", ms: 600 } : rnd() < 0.05 ? { kind: "nrc", nrc: 0x31, ms: lat } : ok(1000, lat)));
    const r = await runLog(p, f.deps, {});
    assert.equal(f.maxInflight, 1, "never two in flight");
    for (let i = 1; i < f.starts.length; i++) assert.ok((f.starts[i] as number) - (f.starts[i - 1] as number) >= LOG_MIN_GAP_MS - 1e-9, `gap at ${i}: ${(f.starts[i] as number) - (f.starts[i - 1] as number)}`);
    // Requests in any one-second window never exceed the budget by more than one.
    for (let i = 0; i < f.starts.length; i++) {
      const inWin = f.starts.filter((t) => t >= (f.starts[i] as number) && t < (f.starts[i] as number) + 1000).length;
      assert.ok(inWin <= LOG_BUDGET_HZ + 1, `window at ${f.starts[i]}: ${inWin}`);
    }
    for (let i = 1; i < f.samples.length; i++) assert.ok((f.samples[i] as Sample).ms >= (f.samples[i - 1] as Sample).ms, "time never goes back");
    assert.ok(r.requests === f.starts.length);
  }
});

test("[SR-128] real rate: the report gives the rate that was got, which is below the plan when the car is slow", async () => {
  const p = profile({ durationS: 20, signals: [{ id: "a", label: "A", module: 0x12, did: 0xd101, hz: 4, basis: "owner", decode: { type: "u16", endian: "big", byte: 0, scale: 1, offset: 0, unit: "V" } }] });
  const quick = fake(() => ok(1, 10));
  const r1 = await runLog(p, quick.deps, {});
  assert.ok(Math.abs((r1.stats[0]?.achievedHz ?? 0) - 4) < 0.3, String(r1.stats[0]?.achievedHz));
  const slow = fake(() => ok(1, 700));
  const r2 = await runLog(p, slow.deps, {});
  assert.ok((r2.stats[0]?.achievedHz ?? 9) < 1.6, String(r2.stats[0]?.achievedHz));
  assert.ok(r2.requests < 20 * 1.5, "one at a time: slow replies cut the number of requests");
  assert.ok(r1.stop === "done" && r2.stop === "done");
});

test("[SR-128] three silent requests in a row stop it, two slow it, and nothing is made up", async () => {
  const p = profile({ durationS: 600 });
  const f = fake(() => ({ kind: "timeout", ms: 600 }));
  const r = await runLog(p, f.deps, {});
  assert.equal(r.stop, "silent");
  assert.equal(f.starts.length, 3);
  assert.ok(f.samples.every((s) => s.q === "no-answer" && s.v === undefined && s.raw === ""));
  assert.ok(f.markers.some((m) => /Slowed down/.test(m)));
  // Silence that ends in time does not stop it.
  let n = 0;
  const g = fake(() => (++n % 3 === 0 ? { kind: "timeout", ms: 600 } : ok(1)));
  const r2 = await runLog(profile({ durationS: 30 }), g.deps, {});
  assert.equal(r2.stop, "done");
});

test("[SR-128] a signal refused three times in a row is dropped with a marker, and all refused stops the log", async () => {
  const two = profile({ durationS: 60, signals: [1, 2].map((i) => ({ id: `s${i}`, label: `S ${i}`, module: 0x12, did: 0xd100 + i, hz: 1, basis: "owner", decode: { type: "u16", endian: "big", byte: 0, scale: 1, offset: 0, unit: "V" } })) });
  const f = fake((_m, did) => (did === 0xd101 ? { kind: "nrc", nrc: 0x31, ms: 20 } : ok(5)));
  const r = await runLog(two, f.deps, {});
  assert.equal(r.stop, "done");
  assert.equal(f.samples.filter((s) => s.sig === 0 && s.q === "refused").length, 3);
  assert.match(r.stats[0]?.dropped ?? "", /refused it 3 times/);
  assert.ok(f.markers.some((m) => /S 1/.test(m)));
  const all = fake(() => ({ kind: "nrc", nrc: 0x31, ms: 20 }));
  assert.equal((await runLog(two, all.deps, {})).stop, "refused");
  // A busy answer three times stops it.
  const busy = fake(() => ({ kind: "nrc", nrc: 0x21, ms: 20 }));
  assert.equal((await runLog(profile({ durationS: 600 }), busy.deps, {})).stop, "busy");
});

test("[SR-128] it yields: a job, the owner or a full file stops it between two requests, and a link that throws ends it", async () => {
  const p = profile({ durationS: 600 });
  let stopAt = 2000;
  const f = fake(() => ok(1), { interrupt: (now) => (now >= stopAt ? "job" : undefined) });
  const r = await runLog(p, f.deps, {});
  assert.equal(r.stop, "job");
  assert.ok(f.now >= 2000 && f.now < 3500);
  const g = fake(() => ok(1), { full: (n) => (n >= 4 ? "cap" : undefined) });
  assert.equal((await runLog(p, g.deps, {})).stop, "cap");
  assert.equal(g.samples.length, 4);
  const h = fake(() => ok(1), { full: (n) => (n >= 2 ? "disk" : undefined) });
  assert.equal((await runLog(p, h.deps, {})).stop, "disk");
  const throwing: SchedDeps = { ...fake(() => ok(1)).deps, ask: async () => { throw new Error("gone"); } };
  assert.equal((await runLog(p, throwing, {})).stop, "link");
  stopAt = 0;
  assert.equal(f.deps.interrupt(), "job");
});

test("[SR-128] a trigger writes a marker once per crossing and sends nothing", async () => {
  const p = profile({ durationS: 20, triggers: [{ signal: "volt", when: "below", value: 12, mark: "Under 12 V" }] });
  const f = fake((_m, _d, n) => ok(n < 4 ? 13000 : n < 8 ? 11000 : 13000));
  await runLog(p, f.deps, {});
  assert.deepEqual(f.markers, ["Under 12 V"]);
});

test("[SR-128] a signal the session refuses (protected module on a real car) is not asked", async () => {
  const p = builtinProfile("wheel-speeds")!;
  const f = fake(() => ok(1), { allow: (s) => (s.module === 0x29 ? "protected module" : undefined) });
  const r = await runLog(p, f.deps, { durationS: 5 });
  assert.equal(r.stop, "blocked");
  assert.equal(f.starts.length, 0);
  assert.match(r.plan[0]?.skipped ?? "", /protected/);
});

/* ------------------------------------------------------------------ file */

const header = (p: LogProfile, over: Partial<LogHeader> = {}): LogHeader => ({
  format: "opendiag.log/1", kind: "header", session: "abcdef0123456789abcdef0123456789", startedUtc: "2026-12-25T10:00:00.000Z", car: carKeyOf("WBA00000000000000"), source: "practice-car", app: "test",
  profile: { id: p.id, name: p.name, version: p.version, status: p.status, description: p.description, car: p.car },
  signals: p.signals.map((s, idx) => ({ idx, id: s.id, label: s.label, module: s.module, did: s.did, decode: s.decode, basis: s.basis })),
  plan: planRun(p, undefined).plan, budget: { budgetHz: LOG_BUDGET_HZ, minGapMs: LOG_MIN_GAP_MS }, checks: p.checks, triggers: p.triggers, durationS: p.durationS, ...over,
});
const run = (stop: StopWhy = "done") => ({ stop, why: "x", elapsedMs: 5000, slowedBy: 1, plan: [], stats: [], requests: 3 });
const smp = (ms: number, v = 13): Sample => ({ ms, sig: 0, q: "ok", raw: (Math.round(v * 1000).toString(16).toUpperCase().padStart(4, "0")), v });

test("[SR-129] a session round-trips: header, readings, markers and footer, and the hash chain checks", () => {
  const p = profile();
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p));
  assert.equal(w.add(smp(0)), "ok");
  assert.equal(w.add({ ms: 1000, sig: 0, q: "no-answer", raw: "" }), "ok");
  assert.equal(w.marker(1500, "Under 12 V"), "ok");
  assert.equal(w.add(smp(2000, 12.5)), "ok");
  w.finish(run(), "2026-12-25T10:00:05.000Z");
  const r = readLog(st.read(w.name)!);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.log.state, "complete");
  assert.deepEqual(r.log.problems, []);
  assert.equal(r.log.samples.length, 3);
  assert.equal(r.log.samples[1]?.v, undefined, "a missing answer is never given a value");
  assert.equal(r.log.markers[0]?.text, "Under 12 V");
  assert.equal(r.log.footer?.rows, 4);
  assert.ok(!JSON.stringify(r.log).includes("WBA00000000000000"), "no raw VIN");
  const peek = peekLog(st.read(w.name)!);
  assert.equal(peek?.footer?.rows, 4);
  assert.equal(pointerOf(w.name, r.log.header, r.log.footer!).rows, 4);
  assert.ok(isLogPointer(pointerOf(w.name, r.log.header, r.log.footer!)));
});

test("[SR-129] crash mid-write: a torn last line is ignored and says so; a file with no footer is interrupted, not damaged", () => {
  const p = profile();
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p));
  for (let i = 0; i < 5; i++) w.add(smp(i * 1000));
  st.tearNext = 17;
  assert.equal(w.add(smp(5000)), "disk");
  const r = readLog(st.read(w.name)!);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.log.state, "interrupted");
  assert.equal(r.log.samples.length, 5);
  assert.ok(r.log.problems.some((x) => /cut off/.test(x)));
  // Each cut point of the whole file reads back as a clean prefix, never as a wrong reading.
  const text = st.read(w.name)!;
  for (let cut = 1; cut < text.length; cut += 7) {
    const c = readLog(text.slice(0, cut));
    if (!c.ok) continue;
    assert.notEqual(c.log.state === "complete", true);
    for (const s of c.log.samples) assert.ok(Number.isFinite(s.ms));
  }
});

test("[SR-129] changed, dropped, reordered or edited lines break the chain from that line on", () => {
  const p = profile();
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p));
  for (let i = 0; i < 6; i++) w.add(smp(i * 1000, 13 + i * 0.01));
  w.finish(run(), "2026-12-25T10:00:05.000Z");
  const lines = st.read(w.name)!.trimEnd().split("\n");
  const read = (ls: string[]) => { const r = readLog(`${ls.join("\n")}\n`); assert.ok(r.ok); return r.ok ? r.log : (undefined as never); };
  assert.equal(read(lines).state, "complete");
  const dropped = read([...lines.slice(0, 3), ...lines.slice(4)]);
  assert.equal(dropped.state, "damaged");
  assert.equal(dropped.samples.length, 2);
  const swapped = read([lines[0]!, lines[2]!, lines[1]!, ...lines.slice(3)]);
  assert.equal(swapped.state, "damaged");
  const edited = read(lines.map((l, i) => (i === 3 ? l.replace('"ms":2000', '"ms":2001') : l)));
  assert.equal(edited.state, "damaged");
  assert.equal(edited.samples.length, 2);
  const truncated = read(lines.slice(0, 4).concat(lines.slice(-1)));
  assert.equal(truncated.state, "damaged", "footer that does not match what is above it");
  assert.ok(truncated.problems.length > 0);
});

test("[SR-129] timestamps going backwards are refused by the writer and flagged by the reader", () => {
  const p = profile();
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p));
  assert.equal(w.add(smp(2000)), "ok");
  assert.equal(w.add(smp(1000)), "disk", "a reading earlier than the last is refused");
  assert.equal(w.add(smp(NaN)), "disk");
  assert.equal(w.marker(500, "late marker"), "ok", "a marker is placed at the last time, never before it");
  const r = readLog(st.read(w.name)!);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.log.markers[0]?.ms, 2000);
  // A file made by hand with time going back: the reader flags it.
  const h = JSON.stringify(header(p));
  const st2 = new MemoryLogStorage();
  const w2 = new LogWriter(st2, header(p, { session: "11111111111111111111111111111111" }));
  w2.add(smp(3000));
  const text = st2.read(w2.name)!.split("\n");
  assert.ok(h.length > 0 && text.length > 1);
  const forged = readLog(text[0] + "\n" + text[1]!.replace('"ms":3000', '"ms":-5') + "\n");
  assert.ok(forged.ok && forged.log.state === "damaged");
});

test("[SR-129] size limit: at the cap it stops, says so in the footer, and keeps everything it wrote", () => {
  const p = profile();
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p), { capBytes: 9000 });
  let n = 0;
  let r: string = "ok";
  while (r === "ok" && n < 1000) r = w.add(smp(n++ * 100));
  assert.equal(r, "cap");
  assert.ok(w.nearCap);
  w.finish(run("cap"), "2026-12-25T10:00:05.000Z");
  assert.ok((st.bytes(w.name) as number) <= 9000, String(st.bytes(w.name)));
  const back = readLog(st.read(w.name)!, { capBytes: 9000 });
  assert.ok(back.ok);
  if (!back.ok) return;
  assert.equal(back.log.state, "complete");
  assert.equal(back.log.samples.length, n - 1, "nothing silently dropped: every reading that was accepted is there");
  assert.ok(back.log.footer?.warnings.some((x) => /size limit/.test(x)));
  // The folder as a whole: refused with a message, nothing deleted.
  assert.throws(() => new LogWriter(new MemoryLogStorage(), header(p), { folderBytes: 600 * 1024 * 1024 }), (e: unknown) => e instanceof LogError && /Nothing was deleted/.test(e.message) && e.problem === "full");
  const big = "x".repeat(17 * 1024 * 1024);
  assert.equal(readLog(big).ok, false);
});

test("[SR-129] a disk that fails ends the write with a reason and a file that still reads; an unwritable folder says so", () => {
  const p = profile();
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p));
  w.add(smp(0));
  st.failAppend = true;
  assert.equal(w.add(smp(1000)), "disk");
  st.failAppend = false;
  const r = readLog(st.read(w.name)!);
  assert.ok(r.ok && r.log.samples.length === 1 && r.log.state === "interrupted");
  const ro = new MemoryLogStorage();
  ro.createNew = () => { throw new Error("read only"); };
  assert.throws(() => new LogWriter(ro, header(p)), (e: unknown) => e instanceof LogError && e.problem === "unwritable");
  const taken = new MemoryLogStorage();
  new LogWriter(taken, header(p));
  assert.throws(() => new LogWriter(taken, header(p)), /already there/);
});

test("[SR-129] a newer format is refused, and an empty or foreign file says it is not a recording", () => {
  const p = profile();
  const newer = JSON.stringify({ ...header(p), format: "opendiag.log/2" });
  const r = readLog(`${newer}\n`);
  assert.ok(!r.ok && /newer version/.test(r.why));
  for (const t of ["", "\n", "hello", "{}\n", '{"format":"opendiag.log/1"}\n']) assert.equal(readLog(t).ok, false, t);
});

test("[SR-130] a value that does not match its bytes (a wrong scale or unit) is caught when the file is read", () => {
  const p = profile();
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p));
  // 13.0 V is 0x32C8. Say 130 (a wrong scale by ten) with the same bytes.
  w.add({ ms: 0, sig: 0, q: "ok", raw: "32C8", v: 130 });
  const r = readLog(st.read(w.name)!);
  assert.ok(r.ok && r.log.state === "damaged" && /does not match its bytes/.test(r.log.problems[0] ?? ""));
  assert.equal(r.ok ? r.log.samples.length : -1, 0);
  // The unit shown comes from the header only, and only from the allowed list.
  assert.ok(LOG_UNITS.includes("V"));
  const sim = simRecording("sim-idle-good")!;
  for (const s of sim.header.signals) assert.ok(LOG_UNITS.includes(s.decode.unit), s.id);
});

test("[SR-129] CSV: one row per reading, the unit and quality in columns, no value for a missing answer, formulas defanged", () => {
  const p = profile({ signals: [{ id: "volt", label: "+Boost", module: 0x12, did: 0xd101, hz: 1, basis: "owner", decode: { type: "u16", endian: "big", byte: 0, scale: 0.001, offset: 0, unit: "V" } }] });
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p));
  w.add(smp(0));
  w.add({ ms: 500, sig: 0, q: "no-answer", raw: "" });
  w.marker(600, 'He said "stop", then left');
  w.finish(run(), "2026-12-25T10:00:05.000Z");
  const r = readLog(st.read(w.name)!);
  assert.ok(r.ok);
  if (!r.ok) return;
  const csv = toCsv(r.log).trimEnd().split("\n");
  assert.equal(csv[0], "time_s,signal,label,module,identifier,raw_hex,value,unit,quality,source");
  assert.match(csv[1]!, /^0\.000,volt,'\+Boost,0x12,0xD101,32C8,13,V,ok,practice car$/);
  assert.match(csv[2]!, /^0\.500,volt,'\+Boost,0x12,0xD101,,,,no-answer,practice car$/);
  assert.match(csv[3]!, /marker/);
  assert.ok(csv[3]!.includes('"He said ""stop"", then left"'));
  assert.match(toCsv(r.log, "replay").split("\n")[1]!, /,replay$/);
  assert.equal(durationText(125000), "2 min 5 s");
  assert.equal(durationText(5000), "5 s");
});

/* ------------------------------------------------------------------ threshold tests */

const logOf = (p: LogProfile, rows: [number, number, number?][], elapsedMs?: number) => {
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p, { session: "22222222222222222222222222222222" }), { capBytes: 8 * 1024 * 1024 });
  for (const [ms, v, sig] of rows) {
    const s = p.signals[sig ?? 0]!;
    const raw = Math.round((v - s.decode.offset) / s.decode.scale);
    const hex = raw.toString(16).toUpperCase().padStart(2 * ({ u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4 }[s.decode.type]), "0").slice(-2 * ({ u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4 }[s.decode.type]));
    const d = decodeValue(s.decode, Uint8Array.from((hex.match(/../g) ?? []).map((x) => parseInt(x, 16))));
    assert.ok(d.ok);
    w.add({ ms, sig: sig ?? 0, q: "ok", raw: hex, v: d.ok ? d.value : 0 });
  }
  w.finish({ ...run(), elapsedMs: elapsedMs ?? (rows[rows.length - 1]?.[0] ?? 0) }, "2026-12-25T10:05:00.000Z");
  const r = readLog(st.read(w.name)!);
  assert.ok(r.ok);
  return (r as { ok: true; log: import("../src/pro/index.ts").LogRead }).log;
};
const bat = (checks: unknown[]) => profile({ signals: [one().signals[0], { id: "rpm", label: "Engine speed", module: 0x12, did: 0xd102, hz: 1, basis: "owner", decode: { type: "u16", endian: "big", byte: 0, scale: 1, offset: 0, unit: "rpm" } }], checks });
const IDLE = { signal: "rpm", min: 500, max: 1100 };
const within = (o: Record<string, unknown> = {}) => ({ id: "idle-battery", name: "Battery at idle", kind: "within", signal: "volt", min: 12.4, forS: 60, when: IDLE, ...o });
const series = (n: number, v: (i: number) => number, rpm = 800): [number, number, number?][] => Array.from({ length: n }, (_, i): [number, number, number?][] => [[i * 1000, rpm, 1], [i * 1000 + 100, v(i), 0]]).flat() as never;

test("[SR-132] within: pass, warn near the limit, fail with the exact numbers and which readings broke it", () => {
  const p = bat([within({ warnMargin: 0.2 })]);
  const pass = runLogChecks(logOf(p, series(70, () => 13.1)))[0]!;
  assert.equal(pass.verdict, "pass");
  assert.equal(pass.limitsAreGuesses, true, "profile is unverified, so its limits are guesses");
  assert.match(pass.measured, /It does not say what is wrong/);
  const warn = runLogChecks(logOf(p, series(70, () => 12.5)))[0]!;
  assert.equal(warn.verdict, "warn");
  const fail = runLogChecks(logOf(p, series(70, (i) => (i >= 10 && i < 24 ? 12.1 : 13))))[0]!;
  assert.equal(fail.verdict, "fail");
  assert.equal(fail.brokeCount, 14);
  assert.equal(fail.broke.length, 8);
  assert.equal(fail.broke[0]?.value, 12.1);
  assert.equal(fail.broke[0]?.t, 10.1);
  assert.equal(fail.numbers.low, 12.1);
  assert.match(fail.measured, /14 of 70 readings were outside it, the first at 0:10 \(12\.1 V\)/);
  assert.doesNotMatch(fail.measured, /faulty|bad battery|replace|diagnos(is|ed) /i, "a failure never claims a diagnosis");
});

test("[SR-132] within edge cases: exactly at the limit passes, too little time is no-data (but a broken reading still fails), the condition is honoured", () => {
  const p = bat([within()]);
  assert.equal(runLogChecks(logOf(p, series(70, () => 12.4)))[0]!.verdict, "pass", "exactly at the limit is inside it");
  assert.equal(runLogChecks(logOf(p, series(70, () => 12.399)))[0]!.verdict, "fail");
  const short = runLogChecks(logOf(p, series(30, () => 13)))[0]!;
  assert.equal(short.verdict, "no-data");
  assert.match(short.measured, /Only 29 s .* needs 60 s/);
  assert.equal(runLogChecks(logOf(p, series(30, () => 11)))[0]!.verdict, "fail", "a broken reading is a failure even in a short recording");
  // Not idling: the voltage dips while the engine runs at 3000 rpm, which is outside the condition.
  const driving = runLogChecks(logOf(p, series(70, () => 11, 3000)))[0]!;
  assert.equal(driving.verdict, "no-data");
  assert.equal(driving.numbers.samples, 0);
  // Readings that did not come are not values.
  const gaps = logOf(p, series(70, () => 13).filter((_, i) => i % 7 !== 0));
  assert.notEqual(runLogChecks(gaps)[0]!.verdict, "fail");
  // Limits are editable and the result uses the edit.
  const edited = runLogChecks(logOf(p, series(70, () => 12.2)), { "idle-battery": { min: 12 } })[0]!;
  assert.equal(edited.verdict, "pass");
  assert.equal(runLogChecks(logOf(p, series(70, () => 12.2)), { "idle-battery": { min: 12.3 } })[0]!.verdict, "fail");
  assert.equal(runLogChecks(logOf(p, series(40, () => 13)), { "idle-battery": { forS: 30 } })[0]!.verdict, "pass");
  assert.equal(runLogChecks(logOf(p, []))[0]!.verdict, "no-data");
  // A stale condition reading is not used: the engine speed stopped coming 10 s in.
  const stale = logOf(p, [...series(11, () => 13), ...Array.from({ length: 59 }, (_, i): [number, number] => [(i + 11) * 1000 + 100, 11])]);
  assert.equal(runLogChecks(stale)[0]!.numbers.samples, 13, "11 with a fresh engine speed, and 2 more inside the 3 s freshness window");
});

test("[SR-132] a checked profile marks guesses; an owner-verified profile does not", () => {
  const p = { ...bat([within()]), status: "owner-verified" as const };
  const r = runLogChecks(logOf(p, series(70, () => 13)))[0]!;
  assert.equal(r.limitsAreGuesses, false);
});

test("[SR-132] reaches: pass with the time, fail when late, fail when never, no-data when the recording is too short", () => {
  const p = profile({ signals: [{ id: "cool", label: "Coolant", module: 0x12, did: 0xd103, hz: 1, basis: "owner", decode: { type: "u8", endian: "big", byte: 0, scale: 1, offset: -40, unit: "°C" } }], checks: [{ id: "warm", name: "Warm up", kind: "reaches", signal: "cool", value: 80, direction: "at-least", withinS: 600 }] });
  const rows = (f: (i: number) => number, n: number): [number, number][] => Array.from({ length: n }, (_, i): [number, number] => [i * 10_000, f(i)]);
  const pass = runLogChecks(logOf(p, rows((i) => 20 + i * 2, 50)))[0]!;
  assert.equal(pass.verdict, "pass");
  assert.match(pass.measured, /reached 80 °C after 5:00/);
  const late = runLogChecks(logOf(p, rows((i) => 10 + i, 90)))[0]!;
  assert.equal(late.verdict, "fail");
  assert.match(late.measured, /only after/);
  const never = runLogChecks(logOf(p, rows(() => 40, 70)))[0]!;
  assert.equal(never.verdict, "fail");
  assert.match(never.measured, /never reached 80 °C/);
  const brief = runLogChecks(logOf(p, rows(() => 40, 10)))[0]!;
  assert.equal(brief.verdict, "no-data");
  assert.equal(runLogChecks(logOf(p, rows(() => 40, 10)), { warm: { value: 30 } })[0]!.verdict, "pass");
  const down = profile({ signals: p.signals as never, checks: [{ id: "cool-down", name: "Cools", kind: "reaches", signal: "cool", value: 50, direction: "at-most", withinS: 100 }] } as never);
  assert.equal(runLogChecks(logOf(down, rows((i) => 90 - i * 10, 10)))[0]!.verdict, "pass");
});

test("[SR-132] spread: the readings differ by at most N, with the pair that broke it named", () => {
  const sigs = ["a", "b"].map((id, i) => ({ id, label: `Wheel ${id}`, module: 0x29, did: 0xd201 + i, hz: 1, basis: "owner", decode: { type: "u16", endian: "big", byte: 0, scale: 0.0625, offset: 0, unit: "km/h" } }));
  const p = profile({ signals: sigs, checks: [{ id: "agree", name: "Wheels agree", kind: "spread", signals: ["a", "b"], maxSpread: 3, when: { signal: "a", min: 10 } }] });
  const pairs = (diff: (i: number) => number, n = 30): [number, number, number][] => Array.from({ length: n }, (_, i): [number, number, number][] => [[i * 1000, 50, 0], [i * 1000 + 50, 50 + diff(i), 1]]).flat() as never;
  assert.equal(runLogChecks(logOf(p, pairs(() => 1)))[0]!.verdict, "pass");
  assert.equal(runLogChecks(logOf(p, pairs(() => 2.7)))[0]!.verdict, "warn");
  const fail = runLogChecks(logOf(p, pairs((i) => (i === 12 ? 5 : 0))))[0]!;
  assert.equal(fail.verdict, "fail");
  assert.equal(fail.broke[0]?.value, 5);
  assert.match(fail.broke[0]?.note ?? "", /Wheel a 50, Wheel b 55/);
  assert.equal(runLogChecks(logOf(p, pairs(() => 4)))[0]!.verdict, "fail");
  assert.equal(runLogChecks(logOf(p, []))[0]!.verdict, "no-data");
  // Below the speed the condition needs: nothing compared.
  const slow = logOf(p, Array.from({ length: 20 }, (_, i): [number, number, number][] => [[i * 1000, 5, 0], [i * 1000 + 50, 20, 1]]).flat() as never);
  assert.equal(runLogChecks(slow)[0]!.verdict, "no-data");
});

test("[SR-132] edited limits are numbers, in range, and only for checks the recording has", () => {
  const known = new Set(["idle-battery"]);
  assert.deepEqual(checkOverrides(undefined, known), { ok: true, overrides: {} });
  assert.equal(checkOverrides({ "idle-battery": { min: 12 } }, known).ok, true);
  for (const bad of [{ nope: { min: 1 } }, { "idle-battery": { min: "x" } }, { "idle-battery": { min: NaN } }, { "idle-battery": { min: 1e12 } }, { "idle-battery": { service: 1 } }, { "idle-battery": { forS: 0 } }, { "idle-battery": { forS: 1.5 } }, { "idle-battery": { min: 5, max: 1 } }, { "idle-battery": { maxSpread: -1 } }, [], "x", { "idle-battery": [] }]) {
    assert.equal(checkOverrides(bad, known).ok, false, JSON.stringify(bad));
  }
});

/* ------------------------------------------------------------------ built-in simulated recordings */

test("[SR-131] built-in simulated recordings are read through the real reader, say what they are, and drive the checks as intended", () => {
  assert.ok(SIM_RECORDINGS.length >= 3);
  for (const r of SIM_RECORDINGS) {
    const log = simRecording(r.id)!;
    assert.equal(log.state, "complete", r.id);
    assert.equal(log.header.source, "built-in-simulation");
    assert.equal(log.header.profile.status, "unverified");
    assert.ok(log.samples.length > 100);
    for (let i = 1; i < log.samples.length; i++) assert.ok(log.samples[i]!.ms >= log.samples[i - 1]!.ms);
    for (let i = 1; i < log.samples.length; i++) assert.ok(log.samples[i]!.ms - log.samples[i - 1]!.ms >= 0, "ordered");
    assert.match(toCsv(log).split("\n")[1]!, /built-in simulation$/);
  }
  const good = runLogChecks(simRecording("sim-idle-good")!);
  assert.deepEqual(good.map((c) => c.verdict), ["pass", "pass", "pass", "pass"]);
  const weak = runLogChecks(simRecording("sim-idle-weak")!);
  assert.ok(weak.some((c) => c.verdict === "fail"));
  const cold = runLogChecks(simRecording("sim-cold-start")!);
  assert.equal(cold.find((c) => c.id === "warm-up")?.verdict, "pass");
  assert.equal(simRecording("nope"), undefined);
});

test("[SR-128] replies that get slower and slower slow the whole log down, and it never speeds up again", async () => {
  const p = profile({ durationS: 60, signals: [{ id: "a", label: "A", module: 0x12, did: 0xd101, hz: 4, basis: "owner", decode: { type: "u16", endian: "big", byte: 0, scale: 1, offset: 0, unit: "V" } }] });
  const f = fake((_m, _d, n) => ok(1, n <= 5 ? 20 : 20 + n * 4));
  const r = await runLog(p, f.deps, {});
  assert.ok(r.slowedBy >= 2, String(r.slowedBy));
  assert.ok(f.markers.some((m) => /replies got slower/.test(m)));
  assert.ok(r.slowedBy <= 8);
  assert.ok(r.stats[0]!.achievedHz < 4);
});

/* ------------------------------------------------------------------ the car history */

import { HistoryStore, MemoryStorage, historyView, PRO_CAR_VIN } from "../src/pro/index.ts";
import type { SafetyState } from "../src/pro/index.ts";

test("[SR-133] a log session is a note in the car history that points at its file, and shows as its own kind of event", () => {
  const SAFE: SafetyState = { state: "safe", realCarMode: false, writesEnabled: true, link: "read-only", ceiling: "on" };
  const h = new HistoryStore(new MemoryStorage(), { vin: PRO_CAR_VIN, appVersion: "0.1.0", now: () => new Date("2026-12-25T10:00:00Z") });
  const p = profile();
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p));
  w.add(smp(0));
  const footer = w.finish({ ...run(), elapsedMs: 130_000 }, "2026-12-25T10:02:10.000Z");
  const ptr = pointerOf(w.name, w.header, footer);
  const rec = h.append("note", { text: `Sensor log "${p.name}" ran for ${durationText(130_000)}. 1 reading. ${ptr.stop}.`, log: ptr }, { mode: "practice", safety: SAFE });
  const loaded = h.load();
  assert.equal(loaded.check.ok, true);
  const ev = historyView(loaded.records).events.find((e) => e.seq === rec.seq)!;
  assert.equal(ev.kind, "log");
  assert.match(ev.text, /ran for 2 min 10 s/);
  // A plain note is still a note, and a note whose log field is not a pointer is refused as damaged, not shown.
  h.append("note", { text: "hello" }, { mode: "practice", safety: SAFE });
  assert.equal(historyView(h.load().records).events.at(-1)?.kind, "note");
  h.append("note", { text: "x", log: { file: "../x" } as never }, { mode: "practice", safety: SAFE });
  assert.equal(h.load().check.ok, false, "a pointer with a path in it is not a readable record");
});

test("[SR-127] a field the schema does not know is refused, at the top, in a signal, in a decode and in a check", () => {
  const sig = (one().signals as Record<string, unknown>[])[0] as Record<string, unknown>;
  const dec = sig.decode as Record<string, unknown>;
  for (const bad of [
    one({ colour: "red" }),
    one({ signals: [{ ...sig, colour: 1 }] }),
    one({ signals: [{ ...sig, decode: { ...dec, rounding: 2 } }] }),
  ]) {
    const r = checkProfile(bad);
    assert.equal(r.ok, false);
    assert.match(r.ok ? "" : r.why, /unknown field/);
  }
});
