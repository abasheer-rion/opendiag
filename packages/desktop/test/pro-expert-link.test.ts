// Expert slice 2: the Link screen. Validators, the timing clamp and its lock, read only per connection, the verdict line,
// profiles, discovery and the new look-only channels. The rules are plain TypeScript shared by the window and main.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SimTransport } from "../../core/src/index.ts";
import { proCar } from "../../core/src/pro/index.ts";
import { PRO_ALLOWED, PRO_CHANNELS, PRO_FORBIDDEN_WORDS, IpcRejected, parseConnect, parseFindAdapters, parseProfile, parseProfileDrop, parseTiming } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import {
  BACKOFF_MAX_LEN,
  DEFAULT_GATEWAY,
  DEFAULT_PORT,
  DEFAULT_TESTER,
  NO_LINK,
  TIMING_DEFAULT,
  TIMING_FIELDS,
  WAYS_IN,
  allowedRange,
  changedTiming,
  classifyHost,
  clampTiming,
  defaultProfile,
  diagFactFrom,
  fieldState,
  gatewayReason,
  hexReason,
  histogram,
  hostReason,
  latency,
  linkTiming,
  linkVerdict,
  parseHexByte,
  parsePortText,
  portReason,
  profileFromText,
  profileProblems,
  profileToText,
  readOnlyReasons,
  sinceWord,
  testerReason,
  timingRefusal,
  verdictIn,
  whyNothing,
} from "../pro-ui/src/expert/link-rules.ts";
import type { LinkInfo, Timing, VerdictIn } from "../pro-ui/src/expert/link-rules.ts";

const ui = join(import.meta.dirname, "..", "pro-ui", "src");
const src = (f: string) => readFileSync(join(ui, f), "utf8");
const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pro-link-"));
  dirs.push(d);
  return d;
};
const T = (o: Partial<Timing> = {}): Timing => ({ ...TIMING_DEFAULT, backoffMs: [...TIMING_DEFAULT.backoffMs], ...o });

/* ----------------------------------------------------------------- validators */

test("host: loopback, private and link-local are allowed, public and malformed are not, leading zeros are refused", () => {
  assert.deepEqual(["127.0.0.1", "169.254.12.4", "192.168.0.10", "10.1.2.3", "172.16.0.1", "172.31.255.255", "172.32.0.1", "8.8.8.8", "169.253.1.1", "1.2.3", "01.2.3.4", "1.2.3.256", "a.b.c.d", "", "1.2.3.4.5", " 1.2.3.4"].map(classifyHost), ["loopback", "link-local", "private", "private", "private", "private", "public", "public", "public", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid", "invalid"]);
  assert.equal(hostReason("169.254.1.1"), "");
  assert.equal(hostReason("127.0.0.1"), "");
  assert.match(hostReason("8.8.8.8"), /not a local address/);
  assert.match(hostReason("nope"), /four numbers/);
});

test("hex bytes, ports and the two address rules", () => {
  assert.deepEqual(["F4", "0xf4", "0XF4", " 10 ", "4", "", "G1", "100", "-1", "0x"].map(parseHexByte), [0xf4, 0xf4, 0xf4, 0x10, 4, undefined, undefined, undefined, undefined, undefined]);
  assert.equal(hexReason("F4"), "");
  assert.equal(hexReason("zz"), "hex 00-FF");
  assert.deepEqual(["6801", "1", "65535", "0", "65536", "-1", "68x", "", "007", "123456"].map(parsePortText), [6801, 1, 65535, undefined, undefined, undefined, undefined, undefined, 7, undefined]);
  assert.equal(portReason("6801"), "");
  assert.equal(portReason("0"), "port 1-65535");
  // The tester must sit in the block the scan never sends to, so a typed value can never name a module.
  assert.equal(testerReason(0xf4), "");
  assert.equal(testerReason(0xf0), "");
  assert.equal(testerReason(0xff), "");
  assert.match(testerReason(0xef), /0xF0-0xFF/);
  assert.match(testerReason(0x10), /0xF0-0xFF/);
  // The gateway is a module address: not the broadcast, not the tester block.
  assert.equal(gatewayReason(0x10), "");
  assert.equal(gatewayReason(0x00), "");
  assert.equal(gatewayReason(0xef), "");
  assert.match(gatewayReason(0xdf), /not 0xDF/);
  assert.match(gatewayReason(0xf4), /0x00-0xEF/);
});

/* ----------------------------------------------------------------- timing: clamp, tones, lock */

test("timing: the defaults are inside their own clamp and show as default", () => {
  assert.equal(timingRefusal(TIMING_DEFAULT), "");
  assert.deepEqual(clampTiming(TIMING_DEFAULT).notes, []);
  assert.deepEqual(changedTiming(TIMING_DEFAULT), []);
  for (const f of TIMING_FIELDS) assert.equal(fieldState(TIMING_DEFAULT, f.key), "default", f.key);
  assert.equal(linkTiming(TIMING_DEFAULT).pendingWaitMs, 5000);
  assert.equal(linkTiming(TIMING_DEFAULT).maxPending, 100);
});

test("timing clamp: every value is pulled inside its hard range, from either side, and the note says what changed", () => {
  const low = clampTiming(T({ testerPresentMs: 1, s3Ms: 1, p2Ms: 0, p2StarMs: 0, pendingLimit: 0, deadlineMs: 0, connectTimeoutMs: 0 }));
  const high = clampTiming(T({ testerPresentMs: 999_999, s3Ms: 999_999, p2Ms: 999_999, p2StarMs: 999_999, pendingLimit: 999_999, deadlineMs: 999_999_999, connectTimeoutMs: 999_999 }));
  for (const f of TIMING_FIELDS.filter((x) => x.key !== "backoffMs")) {
    const k = f.key as Exclude<keyof Timing, "backoffMs">;
    assert.ok(low.value[k] >= f.hard[0] && low.value[k] <= f.hard[1], `${k} low ${low.value[k]}`);
    assert.ok(high.value[k] >= f.hard[0] && high.value[k] <= f.hard[1], `${k} high ${high.value[k]}`);
    assert.ok(low.notes.some((n) => n.key === k) && high.notes.some((n) => n.key === k), `${k} noted`);
  }
  const n = high.notes.find((x) => x.key === "p2StarMs")!;
  assert.deepEqual([n.from, n.to], [999_999, 30_000]);
  // Not a number at all falls back to the default and is also noted.
  assert.equal(clampTiming(T({ deadlineMs: Number.NaN })).value.deadlineMs, TIMING_DEFAULT.deadlineMs);
  assert.equal(clampTiming(T({ p2Ms: 50.6 })).value.p2Ms, 51);
});

test("timing clamp: tester present never goes past half of S3, whatever S3 is", () => {
  assert.equal(timingRefusal(T({ s3Ms: 2000, testerPresentMs: 2000 })), "tester present is outside the allowed range (250-1000 ms)");
  for (const s3 of [1000, 2000, 4000, 5000, 10_000]) {
    const c = clampTiming(T({ s3Ms: s3, testerPresentMs: 2500 })).value;
    assert.ok(c.testerPresentMs <= s3 / 2, `s3 ${s3}: ${c.testerPresentMs}`);
    assert.deepEqual(allowedRange(T({ s3Ms: s3 }), "testerPresentMs"), [250, Math.min(2500, Math.floor(s3 / 2))]);
  }
  // S3 itself is pulled in first, then tester present is judged against the pulled-in S3.
  const c = clampTiming(T({ s3Ms: 100, testerPresentMs: 2000 }));
  assert.equal(c.value.s3Ms, 1000);
  assert.equal(c.value.testerPresentMs, 500);
});

test("timing clamp: the back-off list is bounded in length and in each entry", () => {
  const c = clampTiming(T({ backoffMs: [1, 20_000, 300, 1, 1, 1, 1, 1, 1, 1, 1] }));
  assert.equal(c.value.backoffMs.length, BACKOFF_MAX_LEN);
  assert.ok(c.value.backoffMs.every((n) => n >= 50 && n <= 10_000));
  assert.ok(c.notes.some((n) => n.key === "backoffMs"));
  assert.ok(clampTiming(T({ backoffMs: [] })).value.backoffMs.length > 0, "an empty list is refilled, never left empty");
  assert.match(timingRefusal(T({ backoffMs: Array(9).fill(500) })), /back-off.*up to 8 entries/);
});

test("timing tones: inside the normal range is std, outside it but inside the clamp is amber, outside the clamp is clamped", () => {
  assert.equal(fieldState(T({ p2Ms: 60 }), "p2Ms"), "std");
  assert.equal(fieldState(T({ p2Ms: 500 }), "p2Ms"), "amber");
  assert.equal(fieldState(T({ p2Ms: 5000 }), "p2Ms"), "clamped");
  assert.equal(fieldState(T({ pendingLimit: 5 }), "pendingLimit"), "amber");
  assert.equal(fieldState(T({ pendingLimit: 500 }), "pendingLimit"), "clamped");
  assert.equal(fieldState(T({ backoffMs: [100, 200] }), "backoffMs"), "std");
  assert.equal(fieldState(T({ backoffMs: [60_00, 7000] }), "backoffMs"), "amber");
  assert.deepEqual(changedTiming(T({ p2Ms: 60, deadlineMs: 20_000 })), ["p2Ms", "deadlineMs"]);
});

test("timing reaches the link only for the fields the link really uses", () => {
  const l = linkTiming(T({ testerPresentMs: 1000, p2StarMs: 2000, pendingLimit: 9, deadlineMs: 15_000, connectTimeoutMs: 3000, s3Ms: 8000, p2Ms: 90 }));
  assert.deepEqual(l, { testerPresentMs: 1000, pendingWaitMs: 2000, maxPending: 9, deadlineMs: 15_000, connectTimeoutMs: 3000, backoffMs: [250, 500, 1000, 2000, 4000] });
  // S3, P2 and the back-off are shown and saved, and are marked as not used. The screen must say which.
  assert.deepEqual(TIMING_FIELDS.filter((f) => !f.wired).map((f) => f.key), ["s3Ms", "p2Ms", "backoffMs"]);
  for (const f of TIMING_FIELDS.filter((x) => !x.wired)) assert.ok(f.note.length > 0, `${f.key} says why`);
});

test("main refuses what the window only warns about: every out-of-clamp timing is rejected on the way in, none is trimmed", () => {
  const bad: unknown[] = [{ testerPresentMs: 5000 }, { s3Ms: 50 }, { p2StarMs: 100_000 }, { pendingLimit: 5000 }, { deadlineMs: 1 }, { connectTimeoutMs: 99_999 }, { backoffMs: [1] }, { backoffMs: Array(9).fill(500) }, { testerPresentMs: "2000" }, { testerPresentMs: Number.NaN }, { nope: 1 }, { backoffMs: ["a"] }];
  for (const t of bad) assert.throws(() => parseTiming(t), IpcRejected, JSON.stringify(t));
  assert.deepEqual(parseTiming({}), TIMING_DEFAULT);
  assert.equal(parseTiming({ p2StarMs: 2000 }).p2StarMs, 2000);
  assert.throws(() => parseTiming([]), IpcRejected);
  // Tester present against S3 is checked together, so no pair can slip through one at a time.
  assert.throws(() => parseTiming({ s3Ms: 2000, testerPresentMs: 1500 }), /tester present/);
  assert.equal(parseTiming({ s3Ms: 2000, testerPresentMs: 1000 }).testerPresentMs, 1000);
});

test("connect arguments: addresses and timing are checked, the simulator takes none of them", () => {
  assert.deepEqual(parseConnect({ adapter: "enet", host: "169.254.1.1" }), { adapter: "enet", host: "169.254.1.1" });
  const full = parseConnect({ adapter: "enet", host: "192.168.0.10", port: 6801, tester: 0xf5, gateway: 0x10, timing: { p2StarMs: 4000 } });
  assert.equal(full.opts?.tester, 0xf5);
  assert.equal(full.opts?.timing?.p2StarMs, 4000);
  for (const bad of [
    { adapter: "enet", host: "8.8.8.8" },
    { adapter: "enet", host: "169.254.1.1", tester: 0x10 },
    { adapter: "enet", host: "169.254.1.1", tester: 0x100 },
    { adapter: "enet", host: "169.254.1.1", gateway: 0xdf },
    { adapter: "enet", host: "169.254.1.1", gateway: 0xf4 },
    { adapter: "enet", host: "169.254.1.1", timing: { p2Ms: 1 } },
    { adapter: "enet", host: "169.254.1.1", port: 0 },
    { adapter: "enet", host: "169.254.1.1", extra: 1 },
    { adapter: "sim", tester: 0xf4 },
    { adapter: "sim", timing: {} },
    { adapter: "sim", gateway: 0x10 },
  ])
    assert.throws(() => parseConnect(bad), IpcRejected, JSON.stringify(bad));
});

/* ----------------------------------------------------------------- read only per connection */

test("read only: the default way in forces nothing, and every departure from it forces it, with a reason", () => {
  const ok = { port: DEFAULT_PORT, tester: DEFAULT_TESTER, gateway: DEFAULT_GATEWAY, timing: TIMING_DEFAULT, handshake: true };
  assert.deepEqual(readOnlyReasons(ok), []);
  assert.match(readOnlyReasons({ ...ok, handshake: false }).join(), /gateway has not answered/);
  assert.match(readOnlyReasons({ ...ok, port: 13_400 }).join(), /custom port 13400/);
  assert.match(readOnlyReasons({ ...ok, tester: 0xf5 }).join(), /tester address 0xF5/);
  assert.match(readOnlyReasons({ ...ok, gateway: 0x12 }).join(), /gateway address 0x12/);
  assert.match(readOnlyReasons({ ...ok, timing: T({ p2Ms: 60 }) }).join(), /non-default timing: P2 answer|non-default timing: p2 answer/i);
  // Any one change is enough, and several are all named.
  assert.equal(readOnlyReasons({ ...ok, port: 1, tester: 0xf5, gateway: 0x12, timing: T({ deadlineMs: 20_000 }) }).length, 4);
});

test("read only: a connection with a non-default address, port or timing cannot be switched to write, and the refusal names why", async () => {
  // The pretend car has a body module at 0x40, so Real car mode can be offered once the owner says F-series.
  const mk = () => new ProSession(tmp(), { openCar: () => new SimTransport(proCar().car) });
  // Default way in: the owner switch works, as it always did.
  const a = mk();
  await a.connect("enet", "169.254.1.1");
  assert.equal(a.linkInfo().readOnly.length, 0);
  a.setRealCar(true, true);
  assert.equal(a.status().realCarMode, true);
  // Each departure turns it down.
  for (const [extra, port, why] of [
    [{ tester: 0xf5 }, undefined, /tester address 0xF5/],
    [{ gateway: 0x12 }, undefined, /gateway address 0x12/],
    [{ timing: T({ deadlineMs: 20_000 }) }, undefined, /non-default timing/],
    [{}, 6802, /custom port 6802/],
  ] as const) {
    const s = mk();
    await s.connect("enet", "169.254.1.1", port, extra);
    const info = s.linkInfo();
    assert.match(info.readOnly.join(";"), why);
    assert.throws(() => s.setRealCar(true, true), /This connection is read only/);
    assert.equal(s.status().realCarMode, false);
    assert.equal(s.status().writesEnabled, false);
  }
  // A new connection starts the check again: a default connect after a custom one is free of it, and Real car mode is off.
  const b = mk();
  await b.connect("enet", "169.254.1.1", 6802);
  await b.connect("enet", "169.254.1.1");
  assert.deepEqual(b.linkInfo().readOnly, []);
  assert.equal(b.status().realCarMode, false);
});

test("read only: the job guard refuses on a read-only connection even if the switch was somehow on", async () => {
  const s = new ProSession(tmp(), { openCar: () => new SimTransport(proCar().car) });
  await s.connect("enet", "169.254.1.1", 6802);
  (s as unknown as { realCar: boolean; fSeriesConfirmed: boolean }).realCar = true;
  (s as unknown as { fSeriesConfirmed: boolean }).fSeriesConfirmed = true;
  assert.throws(() => (s as unknown as { guard: () => void }).guard(), /read only: custom port 6802/);
});

test("typed host: loopback is shown as a warning on the screen, and a handshake is needed before anything but read only", () => {
  assert.equal(classifyHost("127.0.0.1"), "loopback");
  assert.match(src("expert/link-screen.tsx"), /loopback: the simulator or your own agent, not a car/);
  assert.match(readOnlyReasons({ port: DEFAULT_PORT, tester: DEFAULT_TESTER, gateway: DEFAULT_GATEWAY, timing: TIMING_DEFAULT, handshake: false }).join(), /has not answered/);
  // Nothing in the connection screen connects on its own: the one call is behind a button or Enter in the host field.
  const s = src("expert/link-screen.tsx");
  assert.equal((s.match(/api\.connect\(/g) ?? []).length, 2, "connect ENET and use simulator, nothing else");
  assert.doesNotMatch(s, /useEffect\([^]{0,200}api\.connect/);
});

/* ----------------------------------------------------------------- lock during a job */

test("lock: while a scan or a job is running nothing about the connection can change, and the screen is told", async () => {
  const s = new ProSession(tmp());
  assert.equal(s.linkInfo().locked, false);
  const p = s.scanRead();
  assert.equal(s.linkInfo().locked, true, "locked while the scan runs");
  await assert.rejects(s.connect("sim"), /scan is running/);
  await assert.rejects(s.discover(), /Wait for it to finish/);
  await assert.rejects(s.scanRead(), /already running/);
  await p;
  assert.equal(s.linkInfo().locked, false, "free again after it");
  // A job holding the lock does the same, and a scan waits for it.
  const j = new ProSession(tmp());
  (j as unknown as { active: unknown }).active = {};
  assert.equal(j.linkInfo().locked, true);
  await assert.rejects(j.connect("sim"), /job is running/);
  await assert.rejects(j.scanRead(), /job is running/);
  await assert.rejects(j.discover(), /job is running/);
  // Saving a profile is not a connection change and stays possible.
  assert.doesNotThrow(() => j.profileSave({ ...defaultProfile(), name: "a", host: "169.254.1.1" }));
  // The screen disables every field of the connection and every timing input while locked.
  const code = src("expert/link-screen.tsx");
  assert.ok((code.match(/disabled=\{locked\}/g) ?? []).length >= 6, "the address fields, the timing inputs and the defaults button are disabled by the lock");
  const timingInput = /className=\{`lk-in lk-in-t[\s\S]*?\/>/.exec(code)?.[0] ?? "";
  assert.match(timingInput, /disabled=\{locked\}/, "the timing input itself");
  assert.match(code, /disabled=\{busy !== "" \|\| locked/, "search is off while locked");
  assert.match(code, /canConnect = [^;]*!locked/, "connect is off while locked");
});

/* ----------------------------------------------------------------- the verdict line */

const V = (o: Partial<VerdictIn>): VerdictIn => ({ connected: true, kind: "enet", state: "ready", requests: 10, acks: 10, responses: 10, gatewayErrors: 0, lastGatewayCode: 0, lastGatewayName: "", diag: { kind: "ok", target: 0x12 }, ...o });

test("verdict: one line in codes that name the layer a failure happened in", () => {
  const line = (o: Partial<VerdictIn>) => linkVerdict(V(o)).line;
  assert.equal(line({ connected: false, kind: "none" }), "LINK - / TRANSPORT - / DIAG -");
  assert.equal(line({ kind: "sim", state: "sim" }), "LINK SIM / TRANSPORT SIM / DIAG OK");
  assert.equal(line({}), "LINK OK / TRANSPORT OK / DIAG OK");
  // Link layer: not up, so the others are not talked about.
  assert.equal(line({ state: "connecting" }), "LINK WAIT / TRANSPORT - / DIAG -");
  assert.equal(line({ state: "lost" }), "LINK LOST / TRANSPORT - / DIAG -");
  assert.equal(line({ state: "closed" }), "LINK CLOSED / TRANSPORT - / DIAG -");
  // Transport: the gateway answered with an error, or never acknowledged.
  assert.equal(line({ state: "degraded", lastGatewayCode: 0x43, lastGatewayName: "incorrect destination address", diag: { kind: "no-answer", target: 0x10 } }), "LINK DEGRADED / TRANSPORT ERR 0x43 incorrect destination address / DIAG -");
  assert.equal(line({ acks: 0, responses: 0, diag: { kind: "none" } }), "LINK OK / TRANSPORT NO-ACK / DIAG -");
  assert.equal(line({ requests: 0, acks: 0, responses: 0, diag: { kind: "none" } }), "LINK OK / TRANSPORT - / DIAG -");
  // Diagnostic layer: the car's own answer, with the module and the code.
  assert.equal(line({ diag: { kind: "no-answer", target: 0x10 } }), "LINK OK / TRANSPORT OK / DIAG NO-ANSWER 0x10");
  assert.equal(line({ diag: { kind: "negative", target: 0x40, nrc: 0x31, nrcName: "request out of range" } }), "LINK OK / TRANSPORT OK / DIAG NEG 0x40 0x31 request out of range");
  assert.equal(line({ diag: { kind: "none" } }), "LINK OK / TRANSPORT OK / DIAG -");
  // A stale gateway error after the link is healthy again does not paint it red.
  assert.equal(line({ lastGatewayCode: 0x40, lastGatewayName: "incorrect tester address" }), "LINK OK / TRANSPORT OK / DIAG OK");
});

test("verdict: tone is the worst layer, and green only when every layer is", () => {
  const tone = (o: Partial<VerdictIn>) => linkVerdict(V(o)).tone;
  assert.equal(tone({}), "ok");
  assert.equal(tone({ kind: "sim", state: "sim" }), "ok");
  assert.equal(tone({ connected: false, kind: "none" }), "neutral");
  assert.equal(tone({ state: "lost" }), "alert");
  assert.equal(tone({ state: "degraded" }), "warn");
  assert.equal(tone({ diag: { kind: "no-answer", target: 0x10 } }), "alert");
  assert.equal(tone({ diag: { kind: "negative", target: 0x40, nrc: 0x22, nrcName: "conditions not correct" } }), "warn");
  assert.equal(tone({ acks: 0, responses: 0, diag: { kind: "none" } }), "alert");
  // A routine "I do not have that" (unknown identifier) is a working link, not a warning. Busy and the like are still amber.
  assert.equal(tone({ diag: { kind: "negative", target: 0x12, nrc: 0x31, nrcName: "request out of range" } }), "ok");
  assert.equal(tone({ diag: { kind: "negative", target: 0x12, nrc: 0x21, nrcName: "busy" } }), "warn");
  assert.equal(tone({ diag: { kind: "negative", target: 0x12, nrc: 0x31, nrcName: "request out of range" }, state: "degraded" }), "warn");
});

test("verdict: made from what main reports, an unconnected link reads as dashes", () => {
  assert.equal(linkVerdict(verdictIn(NO_LINK)).line, "LINK - / TRANSPORT - / DIAG -");
  const info: LinkInfo = { ...NO_LINK, kind: "enet", state: "ready", handshake: true, stats: { requests: 3, responses: 3, timeouts: 0, pendingFrames: 0, acks: 3, aliveChecks: 0, gatewayErrors: 0, linkDrops: 0, reconnects: 0, retries: 0, lateReplies: 0, strayReplies: 0, lastGatewayCode: 0, lastGatewayName: "", txBytes: 40, rxBytes: 40, lastMs: 4, minMs: 1, maxMs: 4, totalMs: 9 }, diag: { kind: "ok", target: 0x12 } };
  assert.equal(linkVerdict(verdictIn(info)).line, "LINK OK / TRANSPORT OK / DIAG OK");
});

test("diag fact: only a module that answered before counts, pending is a wait, a refusal carries its code", () => {
  const e = (dir: string, target: number | null, hex = "") => ({ dir, target, hex });
  const named = (n: number) => `nrc${n}`;
  assert.deepEqual(diagFactFrom([], new Set([0x12])), { kind: "none" });
  // Silence from an address that never answered is normal while scanning.
  assert.deepEqual(diagFactFrom([e("tx", 0x55), e("err", 0x55)], new Set([0x12])), { kind: "none" });
  assert.deepEqual(diagFactFrom([e("rx", 0x12, "62 F1 90"), e("err", 0x12)], new Set([0x12])), { kind: "no-answer", target: 0x12 });
  assert.deepEqual(diagFactFrom([e("err", 0x12), e("rx", 0x12, "62 F1 90")], new Set([0x12])), { kind: "ok", target: 0x12 });
  assert.deepEqual(diagFactFrom([e("rx", 0x40, "7F 22 31")], new Set([0x40]), named), { kind: "negative", target: 0x40, nrc: 0x31, nrcName: "nrc49" });
  assert.deepEqual(diagFactFrom([e("rx", 0x12, "62 F1 90"), e("rx", 0x12, "7F 22 78")], new Set([0x12])), { kind: "ok", target: 0x12 });
  assert.deepEqual(diagFactFrom([e("evt", null), e("tx", 0x12)], new Set([0x12])), { kind: "none" });
});

/* ----------------------------------------------------------------- ways in, discovery, small helpers */

test("ways in: ranked as the spec says, the simulator last, only ENET over HSFZ and the simulator connect, every other row says why not", () => {
  assert.deepEqual(WAYS_IN.map((w) => w.rank), WAYS_IN.map((_, i) => i + 1));
  assert.equal(WAYS_IN[0]!.id, "enet-hsfz");
  assert.equal(WAYS_IN.at(-1)!.id, "sim");
  assert.equal(WAYS_IN.at(-2)!.id, "replay");
  assert.deepEqual(WAYS_IN.filter((w) => w.supported).map((w) => w.id), ["enet-hsfz", "sim"]);
  for (const w of WAYS_IN.filter((x) => !x.supported)) assert.ok(w.why.length > 8, `${w.id} says why`);
  for (const id of ["enet-doip", "icom", "serial", "wifi-elm", "ble", "socketcan", "j2534", "kline", "remote", "replay"]) assert.ok(WAYS_IN.some((w) => w.id === id), id);
  assert.ok(WAYS_IN.every((w) => w.de && w.en && w.tag));
});

test("why nothing: one line per thing that can be checked from here, and the ones that cannot say so", () => {
  const none = whyNothing({ interfaces: [], found: [], ran: false, refused: false });
  assert.equal(none[0]!.code, "UNKNOWN", "before a search an empty list says nothing");
  assert.equal(none.find((x) => /169\.254/.test(x.line))!.code, "UNKNOWN");
  const empty = whyNothing({ interfaces: [], found: [], ran: true, refused: false });
  assert.equal(empty[0]!.code, "FAIL", "after a search, no interface is a finding");
  assert.equal(none.find((x) => /no search/.test(x.line))!.code, "UNKNOWN");
  const searched = whyNothing({ interfaces: [{ name: "en5", address: "169.254.3.4", netmask: "255.255.0.0", linkLocal: true }], found: [], ran: true, refused: false });
  assert.equal(searched[0]!.code, "OK");
  assert.equal(searched[1]!.code, "OK");
  assert.equal(searched.find((x) => /identify/.test(x.line))!.code, "FAIL");
  const wrong = whyNothing({ interfaces: [{ name: "en0", address: "192.168.1.5", netmask: "255.255.255.0", linkLocal: false }], found: [], ran: true, refused: true });
  assert.equal(wrong[1]!.code, "WARN");
  assert.equal(wrong.at(-1)!.code, "FAIL");
  assert.ok(wrong.some((x) => /activation line, ignition/.test(x.line) && x.code === "UNKNOWN"), "what cannot be read from here is said");
});

test("reply times: bins, mean and the empty case", () => {
  const h = histogram([1, 4.9, 5, 9, 60, 99, 100, 5000]);
  assert.deepEqual(h.map((b) => b.n), [2, 2, 0, 0, 2, 1, 0, 1]);
  assert.equal(h.reduce((a, b) => a + b.n, 0), 8);
  assert.deepEqual(latency([]), { n: 0, last: 0, min: 0, mean: 0, max: 0 });
  assert.deepEqual(latency([4, 8, 6]), { n: 3, last: 6, min: 4, mean: 6, max: 8 });
  assert.equal(sinceWord(4200), "4s");
  assert.equal(sinceWord(184_000), "3m04s");
  assert.equal(sinceWord(-5), "0s");
});

/* ----------------------------------------------------------------- profiles */

test("profile: text round trip, and anything odd is refused with one reason", () => {
  const p = { ...defaultProfile(), name: "F30 garage", host: "169.254.7.8", timing: T({ p2StarMs: 4000 }) };
  const back = profileFromText(profileToText(p));
  assert.ok(back.ok);
  if (back.ok) assert.deepEqual(back.profile, p);
  assert.deepEqual(profileProblems(p), []);
  const bad = (o: Record<string, unknown>) => profileFromText(JSON.stringify({ profileVersion: 1, name: "n", host: "169.254.1.1", port: 6801, tester: "F4", gateway: "10", timing: {}, ...o }));
  assert.ok(bad({}).ok);
  for (const o of [{ host: "8.8.8.8" }, { port: 0 }, { tester: "10" }, { gateway: "DF" }, { name: "" }, { name: "a/b" }, { name: "x".repeat(41) }, { timing: { p2Ms: 1 } }, { timing: { nope: 1 } }, { timing: { deadlineMs: "x" } }, { timing: { backoffMs: [1] } }, { extra: 1 }, { tester: 7 }, { host: 5 }]) {
    const r = bad(o);
    assert.equal(r.ok, false, JSON.stringify(o));
  }
  for (const t of ["", "{", "[]", "null", "{}", JSON.stringify({ profileVersion: 2 }), "x".repeat(4001)]) assert.equal(profileFromText(t).ok, false, t.slice(0, 20));
  // A profile holds no secret: its fields are the connection settings and a name, nothing else.
  assert.deepEqual(Object.keys(JSON.parse(profileToText(p)) as object).sort(), ["gateway", "host", "name", "port", "profileVersion", "tester", "timing"]);
});

test("profiles on disk: saved through the channel, mode 600, same name replaces, a hand-edited file cannot get a bad value in, 24 is the most", async () => {
  const dir = tmp();
  const s = new ProSession(dir);
  const d = createProDispatcher(s);
  const call = (ch: string, a?: unknown) => handleProIpc(d, ch, a);
  const good = { name: "garage", host: "169.254.7.8", port: 6801, tester: 0xf4, gateway: 0x10, timing: TIMING_DEFAULT };
  assert.deepEqual(await call(PRO_CHANNELS.profileList), { ok: true, data: [] });
  const saved = (await call(PRO_CHANNELS.profileSave, good)) as { ok: true; data: unknown[] };
  assert.equal(saved.data.length, 1);
  assert.equal(statSync(join(dir, "profiles.json")).mode & 0o777, 0o600);
  await call(PRO_CHANNELS.profileSave, { ...good, port: 6802 });
  assert.equal(((await call(PRO_CHANNELS.profileList)) as { data: unknown[] }).data.length, 1, "same name replaces");
  for (const bad of [{ ...good, host: "8.8.8.8" }, { ...good, tester: 0x10 }, { ...good, timing: { p2Ms: 1 } }, { ...good, name: "../x" }, { ...good, extra: 1 }, "x", null])
    assert.equal(((await call(PRO_CHANNELS.profileSave, bad)) as { ok: boolean }).ok, false, JSON.stringify(bad));
  // The file is edited by hand: the bad entries are dropped when it is read, the good one stays.
  writeFileSync(join(dir, "profiles.json"), JSON.stringify([{ ...good, name: "ok", port: 6801 }, { ...good, name: "evil", host: "8.8.8.8" }, { ...good, name: "evil2", timing: { p2Ms: 1 } }, 5]));
  assert.deepEqual(((await call(PRO_CHANNELS.profileList)) as { data: { name: string }[] }).data.map((p) => p.name), ["ok"]);
  writeFileSync(join(dir, "profiles.json"), "not json");
  assert.deepEqual(((await call(PRO_CHANNELS.profileList)) as { data: unknown[] }).data, []);
  assert.equal(((await call(PRO_CHANNELS.profileDrop, { name: "ok" })) as { ok: boolean }).ok, true);
  for (let i = 0; i < 24; i++) assert.equal(((await call(PRO_CHANNELS.profileSave, { ...good, name: `p${i}` })) as { ok: boolean }).ok, true);
  const over = (await call(PRO_CHANNELS.profileSave, { ...good, name: "one more" })) as { ok: boolean; error?: string };
  assert.equal(over.ok, false);
  assert.match(over.error ?? "", /24 profiles/);
  assert.equal(((await call(PRO_CHANNELS.profileDrop, { name: "p0" })) as { ok: boolean }).ok, true);
  assert.equal(((await call(PRO_CHANNELS.profileDrop, { name: "../x" })) as { ok: boolean }).ok, false);
  assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith(".tmp")), [], "no half-written file is left");
  assert.throws(() => parseProfile({ ...good, name: " " }), IpcRejected);
  assert.throws(() => parseProfileDrop({ name: "a", x: 1 }), IpcRejected);
});

test("discovery through the channel: local answers only, interfaces listed, no VIN in the reply, nothing sent when a job runs", async () => {
  const asked: (string | undefined)[] = [];
  const s = new ProSession(tmp(), {
    discover: async (host) => {
      asked.push(host);
      return [{ host: "169.254.9.9", diagAddress: 0x10 }, { host: "8.8.8.8" }, { host: "not an address" }, { host: "192.168.0.10" }];
    },
  });
  const d = createProDispatcher(s);
  const r = (await handleProIpc(d, PRO_CHANNELS.findAdapters, undefined)) as { ok: true; data: { found: { host: string; mac: string; source: string; diagAddress?: number }[]; interfaces: unknown[] } };
  assert.deepEqual(r.data.found.map((f) => f.host), ["169.254.9.9", "192.168.0.10"], "a public or malformed host is dropped");
  assert.equal(r.data.found[0]!.diagAddress, 0x10);
  assert.equal(r.data.found[0]!.mac, "-");
  assert.equal(r.data.found[0]!.source, "broadcast");
  assert.ok(Array.isArray(r.data.interfaces));
  assert.doesNotMatch(JSON.stringify(r), /vin|WBA/i);
  const typed = (await handleProIpc(d, PRO_CHANNELS.findAdapters, { host: "169.254.1.1" })) as { ok: true; data: { found: { source: string }[] } };
  assert.equal(typed.data.found[0]!.source, "typed");
  assert.deepEqual(asked, [undefined, "169.254.1.1"]);
  for (const bad of [{ host: "8.8.8.8" }, { host: 5 }, { x: 1 }, "169.254.1.1"]) assert.equal(((await handleProIpc(d, PRO_CHANNELS.findAdapters, bad)) as { ok: boolean }).ok, false, JSON.stringify(bad));
  assert.deepEqual(parseFindAdapters(undefined), {});
  assert.deepEqual(parseFindAdapters({}), {});
});

/* ----------------------------------------------------------------- channels and files */

test("channels: every new name is on the list, passes the word ban, and the bridge and preload name it", () => {
  const added = ["linkRead", "findAdapters", "profileList", "profileSave", "profileDrop", "scanRead"] as const;
  const bridge = src("bridge.ts");
  const preload = readFileSync(join(import.meta.dirname, "..", "src", "pro", "preload.cts"), "utf8");
  for (const k of added) {
    const name = PRO_CHANNELS[k];
    assert.ok(PRO_ALLOWED.includes(name), name);
    assert.doesNotMatch(name, PRO_FORBIDDEN_WORDS, name);
    assert.doesNotMatch(k, PRO_FORBIDDEN_WORDS, k);
    assert.ok(bridge.includes(`"${name}"`), `bridge names ${name}`);
    assert.ok(preload.includes(`"${name}"`), `preload names ${name}`);
  }
  for (const name of PRO_ALLOWED) assert.doesNotMatch(name, PRO_FORBIDDEN_WORDS, name);
});

test("channels: the ones that take no argument refuse one", async () => {
  const d = createProDispatcher(new ProSession(tmp()));
  for (const ch of [PRO_CHANNELS.linkRead, PRO_CHANNELS.scanRead, PRO_CHANNELS.profileList]) assert.equal(((await handleProIpc(d, ch, { x: 1 })) as { ok: boolean }).ok, false, `${ch} takes no argument`);
  for (const ch of [PRO_CHANNELS.linkRead, PRO_CHANNELS.scanRead, PRO_CHANNELS.profileList]) assert.equal(((await handleProIpc(d, ch, undefined)) as { ok: boolean }).ok, true, `${ch} works with none`);
});

test("one set of rules: the connection and scan rule files import nothing, so the window and main run the same code", () => {
  for (const f of ["expert/link-rules.ts", "expert/scan-rules.ts"]) assert.doesNotMatch(src(f), /(^|\n)\s*(import|export\s.*from)\s/, f);
  // And main really does import them from the window folder, not a copy.
  const c = readFileSync(join(import.meta.dirname, "..", "src", "pro", "contract.ts"), "utf8");
  assert.match(c, /pro-ui\/src\/expert\/link-rules\.ts/);
  assert.ok(existsSync(join(ui, "expert", "scan-rules.ts")));
});
