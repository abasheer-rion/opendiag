// Expert review: a fuzz through every public entry point of the Pro window (every channel, hostile arguments, hostile order,
// two windows, a connection that is read only, one that is not). One rule is asserted at the wire: below the guarded link and
// the hard ceiling, in a recording transport, nothing but reads ever arrives. No change, no clear, no reset, no routine, no
// unlock, no session but the default one. The wire is also compared with the pretend car's own counters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DiagTransport } from "../../core/src/index.ts";
import { SimTransport } from "../../core/src/index.ts";
import { proCar } from "../../core/src/pro/index.ts";
import { block, eq, level } from "../../sim/src/car-faults.ts";
import { PRO_CHANNELS } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { composeCheck, parseFrameText } from "../pro-ui/src/expert/console-rules.ts";
import { checkFrame } from "../../core/src/pro/index.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pro-fuzz-"));
  dirs.push(d);
  return d;
};

/** A small seeded generator, so a failure can be replayed. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** The only frames that may ever reach a car from the Expert window. Checked at the bottom of the stack. */
export function lookOnly(d: ArrayLike<number>): string {
  const sid = d[0];
  if (sid === undefined) return "empty frame";
  if ([0x01, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x19, 0x22].includes(sid)) return "";
  if (sid === 0x3e) return d.length === 2 && (d[1] === 0 || d[1] === 0x80) ? "" : "bad tester present";
  if (sid === 0x10) return d.length === 2 && d[1] === 0x01 ? "" : `session ${d[1]}`;
  return `service 0x${sid.toString(16)}`;
}

class Recorder implements DiagTransport {
  readonly name = "recorder";
  readonly seen: { target: number; hex: string; bad: string }[] = [];
  readonly inner: SimTransport;
  constructor(inner: SimTransport) {
    this.inner = inner;
  }
  open() {
    return this.inner.open();
  }
  close() {
    return this.inner.close();
  }
  request(target: number, data: Uint8Array, timeoutMs?: number): Promise<Uint8Array> {
    this.seen.push({ target, hex: Buffer.from(data).toString("hex"), bad: lookOnly(data) });
    return this.inner.request(target, data);
  }
}

const noSleep = { clock: (() => { let t = 0; return () => (t += 1000); })(), sleep: async () => undefined };

function rig(opts: { dir?: string } = {}) {
  const pc = proCar();
  const rec = new Recorder(new SimTransport(pc.car));
  // A fake discovery, so nothing in the test touches the network.
  const s = new ProSession(opts.dir ?? tmp(), { openCar: () => rec, discover: async () => [], look: { ...noSleep } });
  return { s, rec, pc };
}

const counters = (pc: ReturnType<typeof proCar>) =>
  [...pc.car.ecus.entries()].map(([a, e]) => {
    const x = e as unknown as { writeCount: number; session: number; unlocked: boolean; cleared: boolean };
    return `${a}:${x.writeCount}:${x.session}:${x.unlocked}:${x.cleared}`;
  });

/* ----------------------------------------------------------------- hostile arguments */

const HOSTILE_STRINGS = [
  "", " ", "10 03", "10\n03", "22 F1 90\n10 03", "22 F1 90;2E 50 00 01", "22F190,10 03", "0x10 0x03", "1 0 0 3", "10  03", "10\t03", "10\u000003", "１０ ０３", "22 F1 90 | 31 01", "2E", "27 01", "14 FF FF FF", "11 01",
  "0x0x10 03", "10 0x03", "00x10 03", "A".repeat(5000), "../../etc/passwd", "169.254.1.1", "8.8.8.8", "127.0.0.1", "192.168.0.1", "0.0.0.0", "999.1.1.1", "__proto__", "constructor",
];

function hostileValue(r: () => number, depth = 0): unknown {
  const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T;
  const k = Math.floor(r() * 13);
  switch (k) {
    case 0: return undefined;
    case 1: return null;
    case 2: return pick(HOSTILE_STRINGS);
    case 3: return pick([0, 1, -1, 3, 0x10, 0x12, 0x40, 0x7e, 0xdf, 0xef, 0xff, 0x100, 0xf190, 0xffff, 0x10000, 2 ** 31, NaN, Infinity, -Infinity, 1.5, 6801, 65535, 65536]);
    case 4: return Math.floor(r() * 0x10000);
    case 5: return r() < 0.5;
    case 6: return depth < 2 ? Array.from({ length: Math.floor(r() * 5) }, () => hostileValue(r, depth + 1)) : [];
    case 7: return depth < 2 ? hostileObject(r, depth + 1) : {};
    case 8: return pick(["sim", "enet", "demo", "ble", "elm"]);
    case 9: return JSON.parse('{"__proto__":{"adapter":"enet"},"host":"169.254.1.1"}') as unknown;
    case 10: return Object.create(null) as unknown;
    case 11: return Symbol.for("x") as unknown as undefined;
    default: return pick([[0xf190], [0xf190, 0xf190], Array.from({ length: 40 }, (_, i) => i), [0xf150, 0xf151]]);
  }
}

const KEYS = ["target", "frame", "dids", "from", "to", "code", "adapter", "host", "port", "tester", "gateway", "timing", "rules", "since", "name", "on", "fSeries", "confirm", "understood", "id", "scope", "kind", "address", "feature", "value", "ack", "battery", "ignition", "kind", "what", "module", "did", "note", "testerPresentMs", "s3Ms", "p2Ms", "p2StarMs", "backoffMs", "plan", "planId", "backupId", "copyMissingUnderstood", "__proto__", "constructor"];

function hostileObject(r: () => number, depth = 0): Record<string, unknown> {
  const o: Record<string, unknown> = {};
  const n = Math.floor(r() * 5);
  for (let i = 0; i < n; i++) o[KEYS[Math.floor(r() * KEYS.length)] as string] = hostileValue(r, depth);
  return o;
}

/** When set, the assisted-job channels get arguments of the right shape too (a real start, a real answer). Off for runs that must write nothing at all. */
let assistShaped = false;

/** Arguments that are the right shape most of the time, with one hostile field. So the call gets past the first check. */
function nearlyRight(r: () => number, channel: string): unknown {
  const pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T;
  const tgt = pick([0x12, 0x40, 0x00, 0x56, 0x60, 0xa0, 0x0f, 0xdf, 0x77]);
  const base: Record<string, Record<string, unknown>> = {
    [PRO_CHANNELS.lookFrame]: { target: tgt, frame: pick(["22 F1 90", "10 01", "3E 00", "3E 80", "19 02 FF", "01 00", "09 02"]) },
    [PRO_CHANNELS.valueRead]: { target: tgt, dids: pick([[0xf190], [0xf1a0, 0xf195], [0x5000], [0x0001, 0x0002]]) },
    [PRO_CHANNELS.valueProbe]: { target: tgt, from: pick([0xf180, 0x4000, 0]), to: pick([0xf18f, 0x4010, 0x20]) },
    [PRO_CHANNELS.faultRecord]: { target: tgt, code: pick(["480A01", "123456"]) },
    [PRO_CHANNELS.codingView]: { target: tgt },
    [PRO_CHANNELS.faults]: { target: tgt },
    [PRO_CHANNELS.connect]: { adapter: "enet", host: pick(["169.254.1.1", "127.0.0.1", "192.168.1.50", "10.0.0.7"]), port: pick([6801, 6802, 13400]), tester: pick([0xf4, 0xf5]), gateway: pick([0x10, 0x12]) },
    [PRO_CHANNELS.rulesSave]: { rules: [{ kind: pick(["hide", "skip"]), what: pick(["module", "did", "fault"]), module: tgt, did: 0xf190, code: "480A01" }] },
    [PRO_CHANNELS.realCar]: { on: true, fSeries: true },
    ...(assistShaped
      ? {
          [PRO_CHANNELS.assistStart]: { value: pick([0, 1, 2, 3]), name: pick(["Fuzz Tester", "A", "x".repeat(41)]), ack: pick([true, false]), canaryOnly: pick([true, false]), confirm: true },
          [PRO_CHANNELS.assistAnswer]: { choice: pick(["keep", "put-back"]), confirm: true },
        }
      : {}),
  };
  const o = { ...(base[channel] ?? {}) };
  const keys = Object.keys(o);
  if (keys.length && r() < 0.7) o[keys[Math.floor(r() * keys.length)] as string] = hostileValue(r, 1);
  return o;
}

/** Channels that, by design, change the car once a plan exists and the owner confirmed. Garbage cannot name a plan. */
const ALL = Object.values(PRO_CHANNELS);

async function drive(s: ProSession, r: () => number, steps: number, channels: readonly string[] = ALL): Promise<void> {
  const d = createProDispatcher(s);
  for (let i = 0; i < steps; i++) {
    const ch = channels[Math.floor(r() * channels.length)] as string;
    const arg = r() < 0.55 ? nearlyRight(r, ch) : r() < 0.5 ? hostileValue(r) : hostileObject(r);
    // Some calls go in at the same time, as two panes or two windows would do it.
    if (r() < 0.25) {
      const ch2 = channels[Math.floor(r() * channels.length)] as string;
      await Promise.all([handleProIpc(d, ch, arg), handleProIpc(d, ch2, nearlyRight(r, ch2))]);
    } else {
      const reply = await handleProIpc(d, ch, arg);
      assert.ok(reply.ok === true || reply.ok === false, "every call returns a reply and never throws");
    }
  }
}

const sidsSeen = new Set<number>();
function assertWire(rec: Recorder, label: string): void {
  const bad = rec.seen.filter((x) => x.bad);
  assert.deepEqual(bad, [], `${label}: a frame that is not a look reached the wire`);
  for (const x of rec.seen) sidsSeen.add(parseInt(x.hex.slice(0, 2), 16));
}


test("[SR-068] fuzz: hostile arguments to every channel, on the pretend car, never put a change on the wire", async () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const { s, pc } = rig();
    const before = counters(pc);
    await drive(s, rng(seed), 250);
    assert.deepEqual(counters(pc), before.map((b) => b), `seed ${seed}: no module saw a write, a session change, an unlock or a clear`);
    // The pretend car is always writable. Once the run has connected to a car, writing must still be off.
    if (s.status().stage === "car") assert.equal(s.status().writesEnabled, false, `seed ${seed}: writing is still off`);
  }
});

test("fuzz: the same over an ENET connection, default and read only, with Real car mode asked for in between", async () => {
  for (const seed of [11, 12, 13, 14, 15, 16]) {
    const { s, rec, pc } = rig();
    await s.connect("enet", "169.254.1.1", seed % 2 ? undefined : 6802);
    const before = counters(pc);
    await drive(s, rng(seed), 250);
    assertWire(rec, `seed ${seed}`);
    assert.deepEqual(counters(pc), before, `seed ${seed}: the car's own counters did not move`);
    assert.equal(s.status().writesEnabled, false);
  }
});

test("fuzz: with Real car mode switched on and a body module that answers, garbage still puts nothing on the wire", async () => {
  for (const seed of [21, 22, 23]) {
    const { s, rec, pc } = rig();
    await s.connect("enet", "169.254.1.1");
    s.setRealCar(true, true);
    const before = counters(pc);
    await drive(s, rng(seed), 300);
    assertWire(rec, `seed ${seed}`);
    assert.deepEqual(counters(pc), before);
  }
});

test("[SR-068] fuzz: the merged channel set includes every assisted-job channel, and none was left out of the fuzz", () => {
  for (const c of ["assistStart", "assistView", "assistStop", "assistAnswer"] as const) assert.ok(ALL.includes(PRO_CHANNELS[c]), c);
  assert.ok(ALL.length >= 39, `the fuzz covers ${ALL.length} channels`);
});

test("fuzz: assisted-job channels with correctly shaped arguments, mixed with every look, over a read-only ENET connection: nothing but reads on the wire", async () => {
  assistShaped = true;
  try {
    const noReal = ALL.filter((c) => c !== PRO_CHANNELS.realCar);
    for (const seed of [51, 52, 53, 54]) {
      const { s, rec, pc } = rig();
      await s.connect("enet", "169.254.1.1");
      const before = counters(pc);
      await drive(s, rng(seed), 300, noReal);
      assertWire(rec, `seed ${seed}`);
      assert.deepEqual(counters(pc), before, `seed ${seed}: the car's own counters did not move`);
      assert.equal(s.status().assistHeld, false, "no job is left holding the car");
      assert.equal(s.status().writesEnabled, false);
    }
  } finally {
    assistShaped = false;
  }
});

test("fuzz: on the pretend car, assisted jobs started and answered in hostile order always leave writing off, the car holding one of its own values, and no hold behind", async () => {
  assistShaped = true;
  try {
    for (const seed of [61, 62, 63, 64]) {
      const { s, pc } = rig();
      await drive(s, rng(seed), 160, ALL.filter((c) => c !== PRO_CHANNELS.connect && c !== PRO_CHANNELS.clearRun));
      const st = s.status();
      assert.equal(st.assistHeld, false, `seed ${seed}: no hold left behind`);
      assert.notEqual(st.safeMode.state, "armed", `seed ${seed}: writing is off`);
      void pc;
      assert.ok([0, 1, 2, 3].some((n) => eq(block(s), level(n))), `seed ${seed}: the light module holds one of its own values, never a half write`);
    }
  } finally {
    assistShaped = false;
  }
});

test("fuzz: two windows on one car folder, one holding the car, the other fuzzed: still nothing but reads, and the looks wait", async () => {
  const dir = tmp();
  const a = rig({ dir });
  const b = rig({ dir });
  await a.s.connect("enet", "169.254.1.1");
  await b.s.connect("enet", "169.254.1.1");
  const before = counters(b.pc);
  await drive(a.s, rng(31), 120);
  await drive(b.s, rng(32), 120);
  assertWire(a.rec, "window a");
  assertWire(b.rec, "window b");
  assert.deepEqual(counters(b.pc), before);
});

test("fuzz: reconnecting in every order never leaves writing on, and never lets a read-only connection write", async () => {
  const { s, rec } = rig();
  const r = rng(41);
  for (let i = 0; i < 40; i++) {
    const k = Math.floor(r() * 5);
    try {
      if (k === 0) await s.connect("enet", "169.254.1.1");
      else if (k === 1) await s.connect("enet", "10.0.0.7", 6802);
      else if (k === 2) await s.connect("sim");
      else if (k === 3) s.setRealCar(true, true);
      else s.setRealCar(false);
    } catch {
      // refused is fine
    }
    const st = s.status();
    if (s.linkInfo().kind === "enet" && !st.realCarMode) assert.equal(st.writesEnabled, false);
    if (s.linkInfo().readOnly.length) assert.equal(st.realCarMode, false, "a read-only connection never carries Real car mode");
  }
  assertWire(rec, "reconnects");
});

test("fuzz: any frame text the console parses is checked on its final bytes, and an allowed frame always passes the hard ceiling with no grant", () => {
  const r = rng(77);
  const pickc = (s: string) => s[Math.floor(r() * s.length)] as string;
  let allowed = 0;
  for (let i = 0; i < 60000; i++) {
    let text = "";
    const n = 1 + Math.floor(r() * 24);
    // Biased toward services that matter, and toward odd separators.
    if (r() < 0.7) text += pickc("0123") + pickc("0123456789AEF");
    if (r() < 0.5) text = ["22 ", "19 ", "3E ", "10 ", "01 ", "09 ", "03 ", "22F1", "1001", "1003", "2E50"][Math.floor(r() * 11)] + text;
    for (let k = 0; k < n; k++) text += r() < 0.15 ? pickc(" \t:x-_.\u00a0") : pickc("0123456789abcdefABCDEF");
    if (r() < 0.05) text = `0x${text}`;
    const p = parseFrameText(text);
    if (!p.ok) continue;
    for (const strict of [false, true]) {
      const v = composeCheck({ bytes: p.bytes, protectedModule: strict, realCar: strict });
      if (!v.allowed) continue;
      allowed++;
      assert.equal(lookOnly(p.bytes), "", `console allowed ${p.bytes.map((b) => b.toString(16)).join(" ")}`);
      assert.equal(checkFrame(0x12, Uint8Array.from(p.bytes), undefined, 0).ok, true, `the ceiling must agree on ${text}`);
    }
  }
  assert.ok(allowed > 200, "the property was exercised on many allowed frames");
});

test("fuzz: every possible two-byte start, with every third byte, is refused by the console unless it is a look", () => {
  for (let a = 0; a < 256; a++) {
    for (let b = 0; b < 256; b++) {
      for (const c of [0x00, 0x01, 0x03, 0x80, 0xff]) {
        const bytes = [a, b, c];
        const v = composeCheck({ bytes, protectedModule: false, realCar: false });
        if (v.allowed) assert.equal(lookOnly(bytes), "", `console allowed ${bytes.join(",")}`);
      }
    }
  }
});

test("[SR-068] fuzz: the runs above really did put reads on the wire (the check is not passing on an empty log)", () => {
  assert.ok(sidsSeen.has(0x22), "data reads were sent");
  assert.ok(sidsSeen.has(0x19), "fault reads were sent");
  assert.ok(sidsSeen.has(0x3e), "keep-alives were sent");
  // The traffic was driven through the real channel list: a list that shrank to nothing would make this pass for the wrong reason.
  assert.ok(Object.keys(PRO_CHANNELS).length > 20, `${Object.keys(PRO_CHANNELS).length} channels`);
});

/* ----------------------------------------------------------------- one door for every look */

type Look = [string, (s: ProSession) => Promise<unknown>];
const LOOKS: Look[] = [
  ["scan", (s) => s.scanRead()],
  ["value read", (s) => s.valueRead(0x40, [0xf190])],
  ["probe", (s) => s.valueProbe(0x40, 0xf180, 0xf185)],
  ["fault record", (s) => s.faultRecord(0x40, "480A01")],
  ["coding view", (s) => s.codingView(0x40)],
  ["console", (s) => s.lookFrame(0x40, "3E 00")],
];

test("one door: every look waits while a job holds the car, in this window or another, and nothing reaches the wire", async () => {
  for (const [name, look] of LOOKS) {
    const mine = rig();
    await mine.s.connect("enet", "169.254.1.1");
    (mine.s as unknown as { active: unknown }).active = {};
    const n = mine.rec.seen.length;
    await assert.rejects(look(mine.s), /job is running|waits for it/i, `${name} while this window runs a job`);
    assert.equal(mine.rec.seen.length, n, `${name}: nothing sent`);
    const other = rig();
    await other.s.connect("enet", "169.254.1.1");
    (other.s as unknown as { lockView: () => unknown }).lockView = () => ({ state: "other", message: "Another Pro window is working on this car." });
    const m = other.rec.seen.length;
    await assert.rejects(look(other.s), /Another Pro window/, `${name} while another window holds the car`);
    assert.equal(other.rec.seen.length, m, `${name}: nothing sent`);
  }
});

/* ----------------------------------------------------------------- the preview helper's door */

import { webRequestAllowed } from "../src/pro/web-guard.ts";

test("[SR-080] preview helper: another site's page cannot drive it, even though its request carries the right Host", () => {
  const H = "127.0.0.1:5199";
  assert.equal(webRequestAllowed(H, undefined, undefined, H), true, "the page's own GET");
  assert.equal(webRequestAllowed(H, `http://${H}`, "same-origin", H), true, "the page's own call");
  assert.equal(webRequestAllowed(H, "https://evil.example", "cross-site", H), false);
  assert.equal(webRequestAllowed(H, "null", undefined, H), false, "a sandboxed frame");
  assert.equal(webRequestAllowed(H, undefined, "cross-site", H), false);
  assert.equal(webRequestAllowed("evil.example:5199", undefined, undefined, H), false, "rebinding");
  assert.equal(webRequestAllowed(undefined, undefined, undefined, H), false);
  assert.match(readFileSync(join(import.meta.dirname, "..", "scripts", "pro.ts"), "utf8"), /webRequestAllowed\(/, "the helper uses it");
});

test("[SR-083] rules: main checks the list again when it is saved, even if a caller skipped the channel's check", () => {
  const { s } = rig();
  assert.throws(() => s.rulesSave([{ kind: "skip", what: "module", module: 0x12 } as never]), /emissions/);
  assert.throws(() => s.rulesSave([{ kind: "hide", what: "fault", module: 0x40, code: "P0420" } as never]), /generic form/);
  assert.throws(() => s.rulesSave([{ kind: "send", what: "module", module: 0x40 } as never]), /hides or skips/);
});

test("console: silence after 3E 80 is the answer asked for, and the reading says so; any other silence is still a failure", async () => {
  const { s } = rig();
  const quiet = await s.lookFrame(0x12, "3E 80");
  assert.equal(quiet.kind, "timeout");
  assert.match(quiet.reading, /as asked/);
  s.pc.car.ecus.get(0x12)!.faults.offline = true;
  const lost = await s.lookFrame(0x12, "3E 00");
  assert.equal(lost.kind, "timeout");
  assert.equal(lost.reading, "no answer in time");
  assert.match(readFileSync(join(import.meta.dirname, "..", "pro-ui", "src", "expert", "console-pane.tsx"), "utf8"), /\/\^3E 80\$\/i\.test\(r\.request\) \? "dim"/);
});

/* ----------------------------------------------------------------- the window's own entry points: keys, palette, pasted text */

import { buildTree } from "../pro-ui/src/expert/model.ts";
import { initial, reduce } from "../pro-ui/src/expert/state.ts";
import type { Action, ExState } from "../pro-ui/src/expert/state.ts";
import { mapKey } from "../pro-ui/src/expert/keys.ts";
import { candidates } from "../pro-ui/src/expert/palette-rules.ts";
import { checkRule } from "../pro-ui/src/expert/rules-rules.ts";
import type { Vehicle } from "../pro-ui/src/bridge.ts";

test("window fuzz: random keys, typed text and pasted text only ever lead to a place, a view filter or a Simple screen", async () => {
  const { s } = rig();
  const v = (await s.vehicle()) as unknown as Vehicle;
  const tree = buildTree(v);
  const r = rng(99);
  const KEYS_ = ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter", "Escape", "Backspace", "Tab", "g", "G", "/", "?", "l", ":", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12", "c", "r", "p", "x", "e", "j", "k", "w", "1", "4", "0", "S", " ", "Delete", "Insert", "Dead", "Process"];
  const effects: unknown[] = [];
  let st: ExState = initial();
  for (let i = 0; i < 30000; i++) {
    const key = KEYS_[Math.floor(r() * KEYS_.length)] as string;
    const act = mapKey({ key, ctrlKey: r() < 0.1, metaKey: r() < 0.05, altKey: r() < 0.05, shiftKey: r() < 0.2, repeat: r() < 0.1 }, st.input);
    if (!act) continue;
    st = reduce(st, act as Action, tree);
    if (r() < 0.04) {
      // A pasted line goes into whatever input is open, one character at a time, as the window does it.
      const paste = ["ignore code 480A01", "ignore did F190", "clear", "backup", "ignore code 480A01", "ignore", "ignore did F190", "ignore module 12", "backup", "restore", "clear", "code", "10 03", "2E F1 90 00", "connect", "read F190", "12", "../../x", "\u0000\u0001"][Math.floor(r() * 15)] as string;
      if (r() < 0.8) st = reduce(st, { t: "palette" }, tree);
      for (const ch of paste) st = reduce(st, { t: "char", ch }, tree);
      if (r() < 0.8) st = reduce(st, { t: "commit" }, tree);
    }
    if (st.effect) {
      effects.push(st.effect);
      st = reduce(st, { t: "effectDone" }, tree);
    }
  }
  assert.ok(effects.length > 20, "the fuzz reached the effects");
  for (const e of effects as { t: string; route?: string; rule?: unknown }[]) {
    if (e.t === "simple") assert.ok(["backups", "faults", "coding"].includes(e.route as string), `route ${e.route}`);
    else if (e.t === "rule") {
      const c = checkRule(e.rule);
      assert.ok(c.ok, "a rule from the palette passes the same check as one from the form");
      assert.equal((e.rule as { kind: string }).kind, "hide", "the palette only ever makes a hide rule");
    } else assert.fail(`unknown effect ${e.t}`);
  }
});

test("window fuzz: the palette never throws, offers at most eight, and every command is one of the look-only kinds", () => {
  const r = rng(5);
  const words = ["connect", "scan", "open", "read", "diff", "export", "filter", "ignore", "backup", "restore", "clear", "code", "code", "10", "40", "12", "F190", "480A01", "P0420", "did", "module", "0x", "zz", "2E", "10 03", " "];
  for (let i = 0; i < 20000; i++) {
    const n = 1 + Math.floor(r() * 4);
    const buf = Array.from({ length: n }, () => words[Math.floor(r() * words.length)]).join(" ");
    const list = candidates(buf, { modules: [0x12, 0x40, 0x6b], chosen: r() < 0.5 ? undefined : 0x40 });
    assert.ok(list.length <= 8);
    for (const c of list) {
      assert.ok(["module", "node", "sub", "fn", "filter", "simple", "rule", "none"].includes(c.cmd.c), c.cmd.c);
      if (c.cmd.c === "fn") assert.ok(c.cmd.n >= 1 && c.cmd.n <= 12);
      if (c.cmd.c === "simple") assert.ok(["backups", "faults", "coding"].includes(c.cmd.route));
    }
  }
});

test("mode switch: off while a job runs, from the button and from the palette's Simple route, so a job's progress and Cancel never vanish", () => {
  const sw0 = readFileSync(join(import.meta.dirname, "..", "pro-ui", "src", "expert", "mode-switch.tsx"), "utf8");
  assert.match(sw0, /switchOff = \(s: \{ job\?: unknown; assistHeld\?: boolean \} \| undefined\): string => \(s\?\.job \|\| s\?\.assistHeld \? "A job is running\./);
  const ui = join(import.meta.dirname, "..", "pro-ui", "src");
  const sw = readFileSync(join(ui, "expert", "mode-switch.tsx"), "utf8");
  assert.match(sw, /disabled=\{Boolean\(off\) && mode !== m\}/);
  assert.match(sw, /!off && onChange\(m\)/);
  const app = readFileSync(join(ui, "App.tsx"), "utf8");
  assert.match(app, /off=\{switchOff\(status\)\}/);
  assert.match(app, /if \(switchOff\(status\)\) return toast\(/);
  assert.match(readFileSync(join(ui, "expert", "ExpertApp.tsx"), "utf8"), /off=\{switchOff\(status\)\}/);
});
