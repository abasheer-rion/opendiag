import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAOS_CATALOGUE, CHAOS_KINDS, ChaosLink, chaosSoak, frameSweep, nrcSweep, patienceSweep } from "../src/chaos.ts";
import { FAILURE_CLASSES } from "../../core/src/pro/index.ts";

// The quick set runs in CI. The long soak runs in the nightly workflow with OPENDIAG_CHAOS_RUNS (see .github/workflows/nightly.yml).
const RUNS = Number(process.env.OPENDIAG_CHAOS_RUNS ?? "60");
const SEED = process.env.OPENDIAG_CHAOS_SEED ?? "chaos-ci";

test("[SR-130] chaos catalogue: every kind of trouble is listed once, and every class it names is on the closed list", () => {
  assert.deepEqual([...CHAOS_CATALOGUE.map((c) => c.kind)].sort(), [...CHAOS_KINDS].sort());
  for (const c of CHAOS_CATALOGUE) for (const k of c.classes) assert.ok((FAILURE_CLASSES as readonly string[]).includes(k), `${c.kind}: ${k}`);
});

test("[SR-130] chaos link: the same seed puts the same trouble on the same requests", async () => {
  const run = async () => {
    const link = new ChaosLink({ name: "x", open: async () => {}, close: async () => {}, request: async (_t, d) => Uint8Array.of((d[0] as number) + 0x40, 1, 2, 3, 4) }, "seed-1");
    link.faults = [{ kind: "bit-flip", at: 0, len: 20, arg: 0 }, { kind: "truncate", at: 5, len: 5, arg: 0 }];
    const out: string[] = [];
    for (let i = 0; i < 12; i++) out.push(Buffer.from(await link.request(1, Uint8Array.of(0x22, 1, 2))).toString("hex"));
    return out;
  };
  assert.deepEqual(await run(), await run());
});

test("[SR-130][SR-131] every refusal code on every kind of request: classified, never crashes, a change is sent once", { timeout: 300_000 }, async () => {
  const r = await nrcSweep();
  assert.equal(r.runs, 10 * 256);
  assert.deepEqual(r.problems.slice(0, 10), []);
});

test("[SR-130][SR-131] damaged replies (cut, padded, flipped, garbled, overlong): nothing hangs, a write is never sent twice", { timeout: 300_000 }, async () => {
  const r = await frameSweep();
  assert.ok(r.runs >= 400);
  assert.deepEqual(r.problems.slice(0, 10), []);
});

test("[SR-132] response pending storms stop at a hard limit, an endless busy stops, a busy write is sent once", async () => {
  const r = await patienceSweep();
  assert.deepEqual(r.problems, []);
});

test(`[SR-130][SR-131][SR-133][SR-134] chaos soak: ${RUNS} assisted jobs with random wire trouble end whole, truthful, bounded and inside the runner`, { timeout: 3_600_000 }, async () => {
  const r = await chaosSoak({ runs: RUNS, seed: SEED });
  console.log(r.notes.join("\n"));
  assert.equal(r.runs, RUNS);
  assert.deepEqual(r.problems.slice(0, 10), []);
});
