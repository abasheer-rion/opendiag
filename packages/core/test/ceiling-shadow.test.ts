import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { checkFrame, type Grant } from "../src/pro/ceiling.ts";
import { startCeilingShadow, type ShadowCheck } from "../src/pro/ceiling-shadow.ts";

// The shadow switch itself, with stand-ins for the second implementation, so these run without a Rust toolchain. The comparison with the real
// Rust ceiling is scripts/rs-shadow.ts, run by the CI job `rust`.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const grant: Grant = { target: 0x12, security: "none", expiresAt: 1000, dids: new Map([[0xf190, { len: 1, mask: Uint8Array.of(1), saved: Uint8Array.of(0x0e) }]]) };
const FRAMES: [number, number[], Grant | undefined, number][] = [
  [0x12, [0x22, 0xf1, 0x90], undefined, 0],
  [0x12, [0x34, 0x00], undefined, 0],
  [0x12, [0x2e, 0xf1, 0x90, 0x0f], grant, 1],
  [0x12, [0x2e, 0xf1, 0x90, 0x0c], grant, 1],
  [0x13, [0x2e, 0xf1, 0x90, 0x0e], grant, 1],
  [0x12, [], grant, 1],
];
const answers = (): unknown[] => FRAMES.map(([t, d, g, n]) => checkFrame(t, Uint8Array.from(d), g, n));
const silent = (): void => {};

test("[SR-139] the shadow is off unless it is started, and after it is stopped", () => {
  let asked = 0;
  const stop = startCeilingShadow(() => (asked++, { ok: true }), silent);
  stop();
  answers();
  assert.equal(asked, 0);
});

test("[SR-139] whatever the second implementation says or does, checkFrame returns the TypeScript answer and the frame bytes are untouched", () => {
  const alone = answers();
  const others: ShadowCheck[] = [
    () => ({ ok: true }),
    () => ({ ok: false, reason: "flash", plain: "no" }),
    () => {
      throw new Error("boom");
    },
    (_target, data) => (data.fill(0x34), { ok: true }),
  ];
  for (const other of others) {
    const stop = startCeilingShadow(other, () => {
      throw new Error("a log that fails");
    });
    try {
      assert.deepEqual(answers(), alone);
      const frame = Uint8Array.of(0x22, 0xf1, 0x90);
      checkFrame(0x12, frame, undefined, 0);
      assert.deepEqual([...frame], [0x22, 0xf1, 0x90]);
    } finally {
      assert.ok(stop().compared > 0);
    }
  }
});

test("[SR-140] a different verdict, reason or sentence, and a throw, are each counted and logged", () => {
  const frame = Uint8Array.of(0x34, 0x00);
  const truth = checkFrame(0x12, frame, undefined, 0);
  assert.ok(!truth.ok);
  const cases: [string, () => ReturnType<typeof checkFrame>, number][] = [
    ["same", () => truth, 0],
    ["accepts", () => ({ ok: true }), 1],
    ["other reason", () => ({ ...truth, reason: "memory" }), 1],
    ["other sentence", () => ({ ...truth, plain: truth.plain + " " }), 1],
    ["throws", () => { throw new Error("boom"); }, 1],
  ];
  for (const [what, other, want] of cases) {
    const lines: string[] = [];
    const stop = startCeilingShadow(other, (l) => lines.push(l));
    checkFrame(0x12, frame, undefined, 0);
    const r = stop();
    assert.equal(r.compared, 1, what);
    assert.equal(r.different, want, what);
    assert.equal(r.first.length, want, what);
    assert.equal(lines.length, want, what);
  }
});

test("[SR-140] only ten differences are kept, all are counted, and a second shadow cannot quietly replace the first", () => {
  const stop = startCeilingShadow(() => ({ ok: false, reason: "flash", plain: "x" }), silent);
  assert.throws(() => startCeilingShadow(() => ({ ok: true }), silent), /already on/);
  for (let i = 0; i < 25; i++) checkFrame(0x12, Uint8Array.of(0x22, 0, i), undefined, 0);
  const r = stop();
  assert.equal(r.different, 25);
  assert.equal(r.first.length, 10);
});

test("[SR-139] no product code turns the shadow on: only scripts and tests name the switch", () => {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.[cm]?[tj]sx?$/.test(e.name) && readFileSync(p, "utf8").includes("startCeilingShadow")) found.push(relative(root, p));
    }
  };
  for (const pkg of readdirSync(join(root, "packages"))) walk(join(root, "packages", pkg));
  const product = found.filter((p) => !/^packages\/[^/]+\/test\//.test(p)).sort();
  assert.deepEqual(product, ["packages/core/src/pro/ceiling-shadow.ts"]);
});

test("[SR-139] a second implementation that changes the permission it is shown cannot change a later TypeScript answer", () => {
  const g: Grant = { target: 0x12, security: "none", expiresAt: 1000, dids: new Map([[0xf190, { len: 1, mask: Uint8Array.of(1), saved: Uint8Array.of(0x0e) }]]) };
  const ask = () => checkFrame(0x12, Uint8Array.of(0x2e, 0xf1, 0x90, 0x0c), g, 1);
  const alone = ask();
  assert.ok(!alone.ok);
  const stop = startCeilingShadow((_t, _d, seen) => {
    const e = seen?.dids.get(0xf190);
    e?.mask.fill(0xff);
    e?.saved.fill(0x0c);
    (seen?.dids as Map<number, unknown> | undefined)?.clear();
    if (seen) Object.assign(seen, { target: 0x13, expiresAt: Infinity });
    return { ok: true };
  }, silent);
  try {
    assert.deepEqual(ask(), alone);
    assert.deepEqual(ask(), alone);
  } finally {
    stop();
  }
  assert.deepEqual(ask(), alone);
});

test("[SR-140] a throw of something that cannot be written as text is still counted", () => {
  const stop = startCeilingShadow(() => {
    throw Object.create(null);
  }, silent);
  checkFrame(0x12, Uint8Array.of(0x34, 0x00), undefined, 0);
  const r = stop();
  assert.equal(r.compared, 1);
  assert.equal(r.different, 1);
});
