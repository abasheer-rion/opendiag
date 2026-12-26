import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LOG_LIMITS, LogWriter, MemoryLogStorage, SIM_RECORDINGS, carKeyOf, checkHeader, checkProfile, decodeValue, isLogPointer, parseProfileText, parseUserProfiles, peekLog, planRun, readLog, runLog, runLogChecks, simRecording, toCsv, BUILTIN_IDS, LOG_BUDGET_HZ, LOG_MIN_GAP_MS,
} from "../src/pro/index.ts";
import type { LogHeader, LogProfile, LogRead, Reply, Sample, SchedDeps } from "../src/pro/index.ts";

/* Independent review of sensor logging (pro-logging). Each test is an attack that was tried; the title says what it would have done. */

const sig = (over: Record<string, unknown> = {}) => ({ id: "temp", label: "Temperature", module: 0x12, did: 0xd103, hz: 1, basis: "owner", decode: { type: "i16", endian: "big", byte: 0, scale: 0.1, offset: 0, unit: "°C" }, ...over });
const one = (over: Record<string, unknown> = {}) => ({ schema: 1, id: "my-rev", name: "Review", version: 1, description: "A profile for the review.", car: "Any", status: "unverified", durationS: 60, triggers: [], checks: [], signals: [sig()], ...over });
const profile = (over: Record<string, unknown> = {}): LogProfile => {
  const r = checkProfile(one(over));
  assert.ok(r.ok, r.ok ? "" : r.why);
  return r.profile;
};
const header = (p: LogProfile, over: Partial<LogHeader> = {}): LogHeader => ({
  format: "opendiag.log/1", kind: "header", session: "abcdef0123456789abcdef0123456789", startedUtc: "2026-12-25T10:00:00.000Z", car: carKeyOf("WBA00000000000000"), source: "practice-car", app: "test",
  profile: { id: p.id, name: p.name, version: p.version, status: p.status, description: p.description, car: p.car },
  signals: p.signals.map((s, idx) => ({ idx, id: s.id, label: s.label, module: s.module, did: s.did, decode: s.decode, basis: s.basis })),
  plan: planRun(p, undefined).plan, budget: { budgetHz: LOG_BUDGET_HZ, minGapMs: LOG_MIN_GAP_MS }, checks: p.checks, triggers: p.triggers, durationS: p.durationS, ...over,
});
const run = () => ({ stop: "done" as const, why: "x", elapsedMs: 5000, slowedBy: 1, plan: [], stats: [], requests: 3 });
const hex16 = (raw: number): string => ((raw & 0xffff).toString(16).toUpperCase().padStart(4, "0"));

function fileOf(p: LogProfile, rows: { ms: number; v: number; q?: Sample["q"] }[], opts: { footer?: boolean } = {}): string {
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p), { capBytes: 64 * 1024 * 1024 });
  for (const r of rows) {
    const raw = Math.round(r.v / 0.1);
    w.add({ ms: r.ms, sig: 0, q: r.q ?? "ok", raw: hex16(raw), v: Math.round(raw * 0.1 * 1e6) / 1e6 });
  }
  if (opts.footer !== false) w.finish(run(), "2026-12-25T10:00:05.000Z");
  return st.read(w.name) as string;
}

/* ------------------------------------------------------------------ profiles: smuggling */

test("[SR-127] review: a service, a write or a frame cannot be hidden by escapes, case, duplicates or prototype keys", () => {
  const good = JSON.stringify(one());
  // JSON escapes of forbidden or prototype names are still those names once parsed.
  for (const [find, put] of [['"hz":1', '"hz":1,"\\u0073ervice":46'], ['"hz":1', '"hz":1,"SERVICE":46'], ['"hz":1', '"hz":1,"Write":true'], ['"hz":1', '"hz":1,"\\u005f_proto__":{"service":46}'], ['"hz":1', '"hz":1,"cons\\u0074ructor":{}'], ['"schema":1', '"schema":1,"frame":"2E"'], ['"did":53507', '"did":53507,"did":53507,"bytes":[46]']] as const) {
    const t = good.replace(find, put);
    assert.notEqual(t, good, find);
    assert.equal(parseProfileText(t).ok, false, put);
  }
  // A duplicate key is read as the last one, and the profile that results is checked as a whole.
  const dup = good.replace('"module":18', '"module":18,"module":300');
  assert.equal(parseProfileText(dup).ok, false);
  // Identifiers and addresses as text, hex strings, floats, negatives, huge numbers: all refused.
  for (const did of ["0xD103", "D103", "0xd103", 54019.5, -1, 0x10000, 2 ** 53, 1e999, "22D103", [0x22, 0xd1, 0x03], null, true, NaN]) assert.equal(checkProfile(one({ signals: [sig({ did })] })).ok, false, String(did));
  for (const module of ["0x12", 18.5, -1, 0xf0, 0xdf, 65535, NaN, null]) assert.equal(checkProfile(one({ signals: [sig({ module })] })).ok, false, String(module));
  // Rates: zero, negative, not a number, too fast, too slow: refused. A profile cannot ask for more than five a second per signal.
  for (const hz of [0, -1, -0.01, NaN, Infinity, 5.01, 100, 0.01, "1", null, [], {}]) assert.equal(checkProfile(one({ signals: [sig({ hz })] })).ok, false, String(hz));
  // A scale so small every reading would round to zero is refused rather than logged as zeros.
  for (const scale of [1e-12, 1e-6, 0, -1e-9]) assert.equal(checkProfile(one({ signals: [sig({ decode: { ...sig().decode, scale } })] })).ok, false, String(scale));
  assert.equal(checkProfile(one({ signals: [sig({ decode: { ...sig().decode, scale: 1e-4 } })] })).ok, true);
  // Duplicate signal ids, too many signals, a nest, a long text: refused.
  assert.equal(checkProfile(one({ signals: [sig(), sig()] })).ok, false);
  assert.equal(checkProfile(one({ signals: Array.from({ length: LOG_LIMITS.maxSignals + 1 }, (_, i) => sig({ id: `s${i}` })) })).ok, false);
  assert.equal(checkProfile(one({ name: "x".repeat(81) })).ok, false);
  // Text that would start a spreadsheet formula or carry a control character cannot be a label or a mark.
  for (const label of ["=1+1", "@SUM(A1)", "a\nb", "a\u0000b", "<script>", "\u202eevil"]) assert.equal(checkProfile(one({ signals: [sig({ label })] })).ok, false, JSON.stringify(label));
});

test("[SR-127] review: a user file of profiles never lets one bad profile through, and never takes a built-in id", () => {
  const p = one();
  const r = parseUserProfiles(JSON.stringify([p, { ...p, id: "idle-check" }, { ...p, id: "my-a", signals: [sig({ service: 0x2e })] }, { ...p, id: "my-b", signals: [sig({ did: "0xD103" })] }, p]), BUILTIN_IDS);
  assert.deepEqual(r.profiles.map((x) => x.id), ["my-rev"]);
  assert.equal(r.problems.length, 4);
  // The profile that comes out is a fresh copy: changing the parsed input afterwards changes nothing.
  const parsed = JSON.parse(JSON.stringify(p)) as Record<string, unknown>;
  const c = checkProfile(parsed);
  assert.ok(c.ok);
  ((parsed.signals as Record<string, unknown>[])[0] as Record<string, unknown>).did = 0x2e00;
  assert.equal(c.ok && c.profile.signals[0]?.did, 0xd103);
});

/* ------------------------------------------------------------------ scheduler: floods and starvation */

function fake(reply: (n: number, now: number) => Reply, o: { interrupt?: SchedDeps["interrupt"] } = {}) {
  const f = { now: 0, starts: [] as number[], ends: [] as number[], inflight: 0, max: 0, samples: [] as Sample[], deps: undefined as unknown as SchedDeps };
  f.deps = {
    clock: () => f.now,
    sleep: async (ms) => void (f.now += ms),
    interrupt: o.interrupt ?? (() => undefined),
    onSample: (s) => void f.samples.push(s) as undefined,
    ask: async () => {
      f.starts.push(f.now);
      f.inflight++;
      f.max = Math.max(f.max, f.inflight);
      const r = reply(f.starts.length, f.now);
      f.now += r.ms;
      f.ends.push(f.now);
      f.inflight--;
      return r;
    },
  };
  return f;
}
const okReply = (ms = 20): Reply => ({ kind: "ok", ms, data: Uint8Array.from([0, 100]) });

test("[SR-128] review: 24 signals at 5 a second each cannot make more than the budget, one at a time, never closer than the gap, whatever the answers", async () => {
  const p = profile({ signals: Array.from({ length: 24 }, (_, i) => sig({ id: `s${i}`, did: 0xd100 + i, hz: 5 })), durationS: 120 });
  for (const mk of [() => okReply(5), () => okReply(400), (n: number): Reply => (n % 2 ? okReply(10) : { kind: "timeout", ms: 600 }), (n: number): Reply => (n % 3 ? okReply(50) : { kind: "nrc", nrc: 0x31, ms: 30 })] as const) {
    const f = fake((n) => mk(n));
    const res = await runLog(p, f.deps);
    assert.equal(f.max, 1, "one request at a time");
    for (let i = 1; i < f.starts.length; i++) assert.ok((f.starts[i] as number) - (f.starts[i - 1] as number) >= LOG_MIN_GAP_MS, `gap ${i}`);
    // In any one second window, no more than the budget.
    for (let i = 0; i + LOG_BUDGET_HZ < f.starts.length; i++) assert.ok((f.starts[i + LOG_BUDGET_HZ] as number) - (f.starts[i] as number) >= 1000 - 1e-6, `budget at ${i}`);
    assert.ok(res.requests <= 120 * LOG_BUDGET_HZ + 1);
  }
});

test("[SR-128] review: the clock jumping back while a log runs never makes a reading earlier than the one before, and the file still reads whole", async () => {
  const p = profile({ durationS: 30 });
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p));
  const f = fake(() => okReply(20));
  let calls = 0;
  const base = f.deps.clock;
  // After the tenth request the clock reads 5 s earlier than it did.
  f.deps.clock = () => (calls > 10 ? base() - 5000 : base());
  const ask = f.deps.ask;
  f.deps.ask = async (m, d) => (calls++, ask(m, d));
  let last = -1;
  let backwards = 0;
  f.deps.onSample = (s) => {
    if (s.ms < last) backwards++;
    last = s.ms;
    return w.add(s) === "ok" ? undefined : "disk";
  };
  const res = await runLog(p, f.deps, { durationS: 12 });
  assert.equal(backwards, 0);
  assert.notEqual(res.stop, "disk", "a clock that went back is not a failing disk");
  w.finish(res, "2026-12-25T10:00:30.000Z");
  const r = readLog(st.read(w.name) as string);
  assert.ok(r.ok && r.log.state === "complete", r.ok ? r.log.problems.join() : "");
});

/* ------------------------------------------------------------------ recordings */

test("[SR-129] review: a negative reading stays a number in the spreadsheet file, and text that looks like a formula is still defanged", () => {
  const p = profile();
  const text = fileOf(p, [{ ms: 0, v: -12.5 }, { ms: 500, v: 3 }, { ms: 1000, v: -0.1 }]);
  const r = readLog(text);
  assert.ok(r.ok && r.log.state === "complete");
  if (!r.ok) return;
  const rows = toCsv(r.log).trimEnd().split("\n");
  assert.match(rows[1] as string, /,-12\.5,°C,ok,/);
  assert.match(rows[3] as string, /,-0\.1,°C,ok,/);
  assert.ok(!rows.join("\n").includes("'-"), "a number was never given a leading quote");
  // Every kind of text starting a formula, in a marker text from a file, is kept as text.
  const hostile: LogRead = { ...r.log, markers: ["=1+1", "+1", "-1", "@A1", "\t=1", "\r=1", "x=1"].map((t, i) => ({ ms: i, text: t })), header: { ...r.log.header, signals: r.log.header.signals.map((s) => ({ ...s, label: "=HYPERLINK(1)" })) } };
  const csv = toCsv(hostile).split("\n");
  for (const line of csv.slice(1)) for (const cell of line.split(",")) if (!/^-?\d+(\.\d+)?$/.test(cell)) assert.doesNotMatch(cell, /^"?[=+\-@]/, line);
  assert.ok(csv.some((l) => l.includes("'=1+1")) && csv.some((l) => l.includes("'+1")) && csv.some((l) => l.includes("'-1")) && csv.some((l) => l.includes("'@A1")));
});

test("[SR-129] review: a header from a file is checked: nothing in it can crash the reader, the list, the spreadsheet or the checks", () => {
  const p = profile({ checks: [{ id: "cold", name: "Cold", kind: "within", signal: "temp", min: -40, forS: 5 }] });
  const good = JSON.parse(fileOf(p, [{ ms: 0, v: 1 }]).split("\n")[0] as string) as Record<string, unknown>;
  assert.ok(checkHeader(good).ok);
  const sigs = good.signals as Record<string, unknown>[];
  const dec = (sigs[0] as { decode: Record<string, unknown> }).decode;
  const bads: [string, Record<string, unknown>][] = [
    ["no profile", { ...good, profile: undefined }], ["null signal", { ...good, signals: [null] }], ["no signals", { ...good, signals: [] }], ["signal index out of place", { ...good, signals: [{ ...sigs[0], idx: 1 }] }],
    ["no module", { ...good, signals: [{ ...sigs[0], module: undefined }] }], ["module as an object", { ...good, signals: [{ ...sigs[0], module: { toString: 1 } }] }], ["a unit not on the list", { ...good, signals: [{ ...sigs[0], decode: { ...dec, unit: "mph" } }] }],
    ["a type not on the list", { ...good, signals: [{ ...sigs[0], decode: { ...dec, type: "f64" } }] }], ["a check on a signal that is not there", { ...good, checks: [{ id: "x", name: "x", kind: "within", signal: "zz", min: 1, forS: 1 }] }],
    ["checks that are not a list", { ...good, checks: "x" }], ["plan of the wrong length", { ...good, plan: [] }], ["an unknown source", { ...good, source: "live-car" }], ["a long session", { ...good, session: "x".repeat(200) }], ["a prototype key", JSON.parse('{"__proto__":{"a":1},"format":"opendiag.log/1","kind":"header"}')],
  ];
  for (const [name, h] of bads) {
    const text = `${JSON.stringify(h)}\n`;
    let r: ReturnType<typeof readLog> | undefined;
    assert.doesNotThrow(() => (r = readLog(text)), name);
    assert.equal(r?.ok, false, name);
    assert.doesNotThrow(() => assert.equal(peekLog(text), undefined, name), name);
  }
  // A field a signal in a header should not have is dropped, not carried: what comes out has only the fields the profile check knows.
  const extra = checkHeader({ ...good, signals: [{ ...sigs[0], service: 46, frame: "2E" }] });
  assert.ok(extra.ok && !("service" in (extra.header.signals[0] as object)) && !("frame" in (extra.header.signals[0] as object)));
  // A header that a newer version wrote is said to be newer, not unreadable.
  const nr = readLog(`${JSON.stringify({ ...good, format: "opendiag.log/2" })}\n`);
  assert.ok(!nr.ok && /newer version/.test(nr.why));
  // Random damage to the header: never an exception, and never "ok" with a signal the profile check would refuse.
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 0x100000000);
  const walk = (v: unknown, depth = 0): unknown => {
    if (Array.isArray(v)) return v.map((x) => (rnd() < 0.05 ? [null, 0, "x", {}, -1][Math.floor(rnd() * 5)] : walk(x, depth + 1)));
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).flatMap(([k, x]): [string, unknown][] => (rnd() < 0.04 ? [] : [[k, rnd() < 0.05 ? [null, 0, "x", {}, -1, 1e999, "=1"][Math.floor(rnd() * 7)] : walk(x, depth + 1)]])));
    return v;
  };
  const full = fileOf(p, [{ ms: 0, v: 1 }, { ms: 500, v: 2 }]).split("\n");
  for (let i = 0; i < 400; i++) {
    const h = walk(JSON.parse(full[0] as string));
    const text = [JSON.stringify(h), ...full.slice(1)].join("\n");
    const r = readLog(text);
    peekLog(text);
    if (r.ok) {
      toCsv(r.log);
      runLogChecks(r.log);
      for (const s of r.log.header.signals) assert.ok(Number.isInteger(s.module) && s.module >= 0 && s.module <= 0xef && Number.isInteger(s.did) && s.did >= 0 && s.did <= 0xffff);
    }
  }
});

test("[SR-129] review: an end marker that does not fit, or names a stop this app does not know, is damage, and the words for a stop come from the app", () => {
  const p = profile();
  const text = fileOf(p, [{ ms: 0, v: 1 }]);
  const lines = text.trimEnd().split("\n");
  const footer = JSON.parse(lines[lines.length - 1] as string) as Record<string, unknown>;
  const withFooter = (f: unknown) => readLog([...lines.slice(0, -1), JSON.stringify(f)].join("\n") + "\n");
  for (const f of [{ ...footer, stop: "pwned" }, { ...footer, stats: "x" }, { ...footer, rows: "1" }, { ...footer, warnings: [1] }, { ...footer, head: 5 }, { kind: "footer" }]) {
    const r = withFooter(f);
    assert.ok(r.ok && r.log.state === "damaged", JSON.stringify(f));
  }
  const r = withFooter({ ...footer, why: "Everything is fine and the car is perfect." });
  assert.ok(r.ok && r.log.state === "complete" && r.log.footer?.why === "The time you chose is up.");
  assert.equal(isLogPointer({ file: "..", head: "a", rows: 1, profile: "x", profileName: "x", durationMs: 1, stop: "done" }), false, "a pointer cannot name the parent folder");
  assert.equal(isLogPointer({ file: "log-a.odlog", head: "a", rows: 1, profile: "x", profileName: "x", durationMs: 1, stop: "done" }), true);
});

test("[SR-129] review: the writer keeps time in whole milliseconds, so two readings that round alike are not called going back", () => {
  const p = profile();
  const w = new LogWriter(new MemoryLogStorage(), header(p));
  assert.equal(w.add({ ms: 100.6, sig: 0, q: "no-answer", raw: "" }), "ok");
  assert.equal(w.add({ ms: 100.7, sig: 0, q: "no-answer", raw: "" }), "ok", "a clock with fractions does not end a log as a disk failure");
  assert.equal(w.add({ ms: 100.2, sig: 0, q: "no-answer", raw: "" }), "disk", "a real step back is still refused");
});

test("[SR-129] review: a recording cut off at any byte reads as interrupted or whole, never as an exception, and never shows a reading that was not written", () => {
  const p = profile();
  const rows = Array.from({ length: 6 }, (_, i) => ({ ms: i * 500, v: i }));
  const text = fileOf(p, rows);
  let shown = 0;
  for (let cut = 0; cut <= text.length; cut += 7) {
    const r = readLog(text.slice(0, cut));
    if (!r.ok) continue;
    assert.ok(r.log.samples.length <= 6);
    shown = Math.max(shown, r.log.samples.length);
    if (cut < text.length) assert.notEqual(r.log.state, "complete", `cut at ${cut}`);
    for (const s of r.log.samples) assert.ok(s.v === undefined || s.v === Math.round(s.v / 0.1) * 0.1 || Math.abs(s.v - Math.round(s.v * 10) / 10) < 1e-9);
  }
  assert.equal(shown, 6);
});

/* ------------------------------------------------------------------ threshold tests: honesty */

const logWith = (checks: unknown[], rows: { ms: number; v: number; q?: Sample["q"] }[]): LogRead => {
  const r = readLog(fileOf(profile({ checks }), rows));
  assert.ok(r.ok);
  return (r as { ok: true; log: LogRead }).log;
};

test("[SR-132] review: readings marked outside the usual range are left out of a check, and a pass must say so instead of passing quietly", () => {
  const within = { id: "cold", name: "Stays above 10", kind: "within", signal: "temp", min: 10, forS: 5 };
  const good = Array.from({ length: 10 }, (_, i) => ({ ms: i * 1000, v: 20 }));
  const plain = runLogChecks(logWith([within], good))[0];
  assert.equal(plain?.verdict, "pass");
  const withOdd = runLogChecks(logWith([within], [...good, { ms: 10_000, v: -40, q: "implausible" }, { ms: 11_000, v: -40, q: "implausible" }]))[0];
  assert.equal(withOdd?.verdict, "warn");
  assert.match(withOdd?.measured ?? "", /2 readings outside the usual range were left out/);
  const spread = { id: "same", name: "Same", kind: "spread", signals: ["temp", "temp2"], maxSpread: 5 };
  const p2 = profile({ signals: [sig(), sig({ id: "temp2", did: 0xd104 })], checks: [spread] });
  const st = new MemoryLogStorage();
  const w = new LogWriter(st, header(p2));
  for (let i = 0; i < 6; i++) for (const s of [0, 1]) w.add({ ms: i * 1000 + s * 100, sig: s, q: i === 5 && s === 1 ? "implausible" : "ok", raw: hex16(200), v: 20 });
  w.finish(run(), "2026-12-25T10:00:05.000Z");
  const r = readLog(st.read(w.name) as string);
  assert.ok(r.ok);
  if (!r.ok) return;
  const res = runLogChecks(r.log)[0];
  assert.equal(res?.verdict, "warn");
  assert.match(res?.measured ?? "", /1 reading outside the usual range was left out/);
});

test("[SR-132] review: a spread check over a recording as long as the size limit allows runs to the end and does not throw", () => {
  const n = 200_000;
  const p2 = profile({ signals: [sig(), sig({ id: "temp2", did: 0xd104 })], checks: [{ id: "same", name: "Same", kind: "spread", signals: ["temp", "temp2"], maxSpread: 5 }] });
  const h = header(p2);
  const samples: Sample[] = [];
  for (let i = 0; i < n; i++) samples.push({ ms: i * 40, sig: i % 2, q: "ok", raw: hex16(200), v: 20 + (i % 7) * 0.1 });
  const log: LogRead = { header: h, samples, markers: [], state: "complete", problems: [] };
  const res = runLogChecks(log)[0];
  assert.ok(res && res.numbers.samples > 100_000, String(res?.numbers.samples));
  assert.equal(res?.verdict, "pass");
});

test("[SR-132] review: float rounding, units and temperature scales cannot move a reading across a limit", () => {
  // 12400 x 0.001 and the like are rounded to six places, so a reading exactly on a limit is on it in every case.
  for (const raw of [12400, 12399, 12401]) {
    const d = decodeValue({ type: "u16", endian: "big", byte: 0, scale: 0.001, offset: 0, unit: "V" }, Uint8Array.from([(raw >> 8) & 0xff, raw & 0xff]));
    assert.ok(d.ok);
    assert.equal(d.ok && (d.value >= 12.4), raw >= 12400, String(raw));
  }
  // 0.1 steps: 1234 x 0.1 is 123.4 and not 123.40000000000001.
  const d2 = decodeValue({ type: "u16", endian: "big", byte: 0, scale: 0.1, offset: 0, unit: "°C" }, Uint8Array.from([0x04, 0xd2]));
  assert.ok(d2.ok && d2.value === 123.4);
  // Offset and sign: an unsigned byte with offset -40 spans -40 to 215; a signed 16-bit value is two's complement.
  assert.ok(decodeValue({ type: "u8", endian: "big", byte: 0, scale: 1, offset: -40, unit: "°C" }, Uint8Array.of(0)).ok);
  const lo = decodeValue({ type: "u8", endian: "big", byte: 0, scale: 1, offset: -40, unit: "°C" }, Uint8Array.of(0));
  assert.ok(lo.ok && lo.value === -40);
  const i16 = decodeValue({ type: "i16", endian: "little", byte: 1, scale: 1, offset: 0, unit: "%" }, Uint8Array.of(9, 0xfe, 0xff));
  assert.ok(i16.ok && i16.value === -2, "little endian: low byte first");
  const u32 = decodeValue({ type: "u32", endian: "big", byte: 0, scale: 1, offset: 0, unit: "count" }, Uint8Array.of(0xff, 0xff, 0xff, 0xff));
  assert.ok(u32.ok && u32.value === 4294967295);
  const i32 = decodeValue({ type: "i32", endian: "little", byte: 0, scale: 1, offset: 0, unit: "count" }, Uint8Array.of(0, 0, 0, 0x80));
  assert.ok(i32.ok && i32.value === -2147483648);
  // A unit the app does not list cannot be attached to a reading, so there is no way to label kelvin or miles as the unit of a check.
  for (const unit of ["K", "mph", "mi", "°F", "psi"]) assert.equal(checkProfile(one({ signals: [sig({ decode: { ...sig().decode, unit } })] })).ok, false, unit);
});

test("[SR-131] review: every built-in recording opens as a replay of a made-up recording, and a recording of any origin never reads as live", () => {
  for (const s of SIM_RECORDINGS) {
    const r = simRecording(s.id);
    assert.ok(r && r.header.source === "built-in-simulation" && r.state === "complete", s.id);
  }
});

test("[SR-128] review: a signal that stops being allowed while the log runs is not asked again, and the recording says why", async () => {
  const p = profile({ signals: [sig({ id: "a", did: 0xd103 }), sig({ id: "b", did: 0xd104 })], durationS: 20 });
  const f = fake(() => okReply(20));
  const asked: number[] = [];
  const ask = f.deps.ask;
  f.deps.ask = async (m, d) => (asked.push(d), ask(m, d));
  const marks: string[] = [];
  f.deps.onMarker = (_ms, t) => void marks.push(t);
  // The owner saves a read-skip rule for identifier 0xD104 after five seconds.
  f.deps.allow = (s) => (s.did === 0xd104 && f.now > 5000 ? "a read-skip rule covers it" : undefined);
  const res = await runLog(p, f.deps);
  const lastB = f.starts.filter((_, i) => asked[i] === 0xd104).pop() as number;
  assert.ok(lastB <= 5000 + 200, `the last request for b was at ${lastB}`);
  assert.ok(asked.filter((d) => d === 0xd103).length > asked.filter((d) => d === 0xd104).length);
  assert.ok(marks.some((m) => /Not asked any more: a read-skip rule covers it/.test(m)), marks.join());
  assert.match(res.stats[1]?.dropped ?? "", /read-skip rule/);
});
