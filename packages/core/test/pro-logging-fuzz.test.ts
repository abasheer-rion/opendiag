import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_PROFILES, LOG_LIMITS, LogWriter, MemoryLogStorage, SIM_RECORDINGS, parseProfileText, peekLog, readLog, runLogChecks, simRecording, toCsv } from "../src/pro/index.ts";

/* Fuzz of the two files the logging feature reads: a profile file and a recording. Seeded, so a failure can be replayed.
   The rule at the bottom: whatever bytes come in, nothing throws, and anything that is accepted asks the car for a read of one
   identifier at a limited rate, with a value inside the ranges the profile check allows. The test also counts what it saw, so
   it cannot pass by feeding in nothing. */

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
const JUNK = ['"service":46', '"write":true', '"did":-1', '"did":1e999', '"hz":0', '"hz":-3', '"hz":NaN', '"__proto__":{}', '"module":240', '"scale":1e-9', "\u0000", "\\u0073", "=1+1", '"constructor":{}', "[", "}", '"stop":"x"', '"kind":"footer"', "9".repeat(400)];

function mutate(text: string, r: () => number, most = 4): string {
  let t = text;
  const n = 1 + Math.floor(r() * most);
  for (let i = 0; i < n; i++) {
    const at = Math.floor(r() * (t.length + 1));
    const k = Math.floor(r() * 6);
    if (k === 0) t = t.slice(0, at) + t.slice(at + 1 + Math.floor(r() * 12));
    else if (k === 1) t = t.slice(0, at) + JUNK[Math.floor(r() * JUNK.length)] + t.slice(at);
    else if (k === 2) t = t.slice(0, at);
    else if (k === 3) t = t.slice(0, at) + String.fromCharCode(Math.floor(r() * 128)) + t.slice(at + 1);
    else if (k === 4) { const lines = t.split("\n"); const a = Math.floor(r() * lines.length); lines.splice(a, 0, lines[Math.floor(r() * lines.length)] ?? ""); t = lines.join("\n"); }
    else t = t.slice(0, at) + t.slice(Math.floor(r() * (t.length + 1)));
  }
  return t;
}

test("[SR-120] fuzz: a profile file of any shape never throws, and anything accepted is a read of one identifier at a limited rate", () => {
  const r = rng(1201);
  const base = JSON.stringify({ schema: 1, id: "fz", name: "Fuzz", version: 1, description: "A fuzz profile.", car: "Any", status: "unverified", durationS: 60, triggers: [], checks: [], signals: [{ id: "t", label: "Temp", module: 18, did: 53507, hz: 1, basis: "owner", decode: { type: "i16", endian: "big", byte: 0, scale: 0.1, offset: 0, unit: "°C" } }] });
  let ok = 0, refused = 0;
  for (let i = 0; i < 6000; i++) {
    const t = i % 7 === 0 ? mutate(JSON.stringify(BUILTIN_PROFILES[i % BUILTIN_PROFILES.length]), r, 2) : mutate(base, r, 2);
    const res = parseProfileText(t);
    if (!res.ok) { refused++; continue; }
    ok++;
    assert.ok(res.profile.signals.length >= 1 && res.profile.signals.length <= LOG_LIMITS.maxSignals);
    for (const s of res.profile.signals) {
      assert.ok(Number.isInteger(s.did) && s.did >= 0 && s.did <= 0xffff, `did ${s.did}`);
      assert.ok(Number.isInteger(s.module) && s.module >= 0 && s.module <= 0xff, `module ${s.module}`);
      assert.ok(s.hz >= LOG_LIMITS.minHzPerSignal && s.hz <= LOG_LIMITS.maxHzPerSignal, `hz ${s.hz}`);
      assert.ok(Math.abs(s.decode.scale) >= LOG_LIMITS.minScale, `scale ${s.decode.scale}`);
      assert.deepEqual(Object.keys(s).sort(), ["basis", "decode", "did", "hz", "id", "label", "module"].sort());
    }
  }
  assert.ok(ok > 50 && refused > 100, `the fuzz saw ${ok} accepted and ${refused} refused`);
});

test("[SR-122] fuzz: a recording of any shape never throws in the reader, the list, the checks or the spreadsheet file", () => {
  const r = rng(1222);
  const ids = SIM_RECORDINGS.map((x) => x.id);
  const texts = ids.map((id) => {
    const rec = simRecording(id)!;
    const st = new MemoryLogStorage();
    const w = new LogWriter(st, rec.header, { capBytes: 64 * 1024 * 1024 });
    for (const x of rec.samples.slice(0, 150)) w.add(x);
    w.finish({ stop: "done", why: "x", elapsedMs: 5000, slowedBy: 1, plan: [], stats: [], requests: 3 }, "2026-01-01T09:05:00.000Z");
    return st.read(w.name) as string;
  });
  for (const t of texts) assert.ok(readLog(t).ok, "the unmutated recordings are read");
  let ok = 0, refused = 0, peeked = 0;
  for (let i = 0; i < 3000; i++) {
    const t = mutate(texts[i % texts.length] as string, r, 2);
    const p = peekLog(t);
    if (p) peeked++;
    const res = readLog(t);
    if (!res.ok) { refused++; continue; }
    ok++;
    for (const s of res.log.samples) assert.ok(s.sig >= 0 && s.sig < res.log.header.signals.length, "a reading points at a signal the header has");
    for (const x of res.log.header.signals) assert.ok(Number.isInteger(x.did) && x.did >= 0 && x.did <= 0xffff);
    assert.ok(Array.isArray(runLogChecks(res.log)));
    const csv = toCsv(res.log, "replay");
    for (const line of csv.split("\n")) for (const cell of line.split(",")) assert.ok(!/^[=@]/.test(cell.replace(/^"/, "")), `formula cell ${cell}`);
  }
  assert.ok(ok > 100 && refused > 100 && peeked > 100, `the fuzz saw ${ok} read, ${refused} refused, ${peeked} listed`);
});
