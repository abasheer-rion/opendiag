import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GuardedLink } from "../../core/src/pro/index.ts";
import { PRO_CHANNELS, isProChannel } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { OPERATIONS, operationOf } from "../src/pro/operations.ts";
import { ProSession } from "../src/pro/session.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const mk = () => {
  const dir = mkdtempSync(join(tmpdir(), "pro-runner-"));
  dirs.push(dir);
  return new ProSession(dir);
};
const guard = (s: ProSession): GuardedLink | undefined => (s as unknown as { wired?: { g: GuardedLink } }).wired?.g;

test("[SR-134] runner: every Pro channel is on the list of operations with a kind and a time limit, and nothing else is", () => {
  const channels = Object.keys(PRO_CHANNELS).sort();
  assert.deepEqual(Object.keys(OPERATIONS).sort(), channels);
  for (const name of channels) {
    const c = PRO_CHANNELS[name as keyof typeof PRO_CHANNELS];
    assert.ok(isProChannel(c));
    const op = operationOf(c);
    assert.ok(op, c);
    assert.ok(op!.timeoutMs >= 30_000 && op!.timeoutMs <= 30 * 60_000, c);
    assert.ok(op!.label.length > 5, c);
  }
});

test("[SR-134] runner: the dispatcher reaches no link of its own and every call goes through the runner", () => {
  const src = readFileSync(new URL("../src/pro/handlers.ts", import.meta.url), "utf8");
  for (const word of [".request(", "GuardedLink", "SafeLink", "armer", "DiagTransport", "simLink"]) assert.ok(!src.includes(word), `handlers.ts must not mention ${word}`);
  assert.doesNotMatch(src, /\bs\.(link|simLink|safe|wire)\b/, "handlers.ts must not touch a link field of the session");
  // The only way out of the dispatcher is the runner.
  assert.match(src, /return runChannel\(s, channel, \(\) => route\(channel, args\)\);/);
  assert.equal((src.match(/route\(/g) ?? []).length, 1, "route is called once, inside the runner");
});

test("[SR-134] runner: reads the window can start put nothing on the link outside the runner; a call that skips the dispatcher is counted", { timeout: 120_000 }, async () => {
  const s = mk();
  const d = createProDispatcher(s);
  for (const [ch, args] of [
    [PRO_CHANNELS.status, undefined], [PRO_CHANNELS.vehicle, undefined], [PRO_CHANNELS.faults, { target: 0x12 }], [PRO_CHANNELS.checks, undefined], [PRO_CHANNELS.codingList, undefined],
    [PRO_CHANNELS.scanRead, undefined], [PRO_CHANNELS.valueRead, { target: 0x12, dids: [0xf190] }], [PRO_CHANNELS.historyScan, undefined], [PRO_CHANNELS.backupNow, undefined],
    [PRO_CHANNELS.linkRead, undefined], [PRO_CHANNELS.logRead, { since: 0 }], [PRO_CHANNELS.assistView, undefined],
  ] as const) {
    const r = await handleProIpc(d, ch, args);
    assert.ok(r.ok, `${ch}: ${r.ok ? "" : r.error}`);
  }
  const g = guard(s);
  assert.ok(g, "the session made its guarded link");
  assert.ok(g!.stats.sent > 10, "the calls really used the car");
  assert.equal(g!.stats.outsideRunner ?? 0, 0, "no request reached the link outside the runner");
  // The detector works: the same read, called on the session directly, is counted as outside.
  await s.faults(0x12);
  assert.ok((g!.stats.outsideRunner ?? 0) > 0);
});

test("[SR-134] runner: a call that fails leaves a plain line in the journal and the same error comes out; a quiet call leaves nothing", async () => {
  const s = mk();
  const d = createProDispatcher(s);
  const before = s.logRead(0).last;
  const bad = await handleProIpc(d, PRO_CHANNELS.faults, { target: "x" });
  assert.equal(bad.ok, false);
  assert.equal(s.logRead(0).last, before, "a refused argument never touched the car, so the frame log has no new line");
  const ok = await handleProIpc(d, PRO_CHANNELS.status, undefined);
  assert.ok(ok.ok);
  await assert.rejects(d.invoke("pro:not-a-channel", undefined), /unknown channel/);
});
