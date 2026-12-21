/**
 * Scenarios for the Expert window's frame log. The log sits in the guarded link, so every scenario here drives the
 * real session on the simulated car and then checks what the log says: frames are there, the hash chain holds, no unlock
 * data is in it, it never grows past its cap, and a dying link leaves error lines and not a crash.
 * Everything runs on the simulated car. Nothing here has touched a real one.
 */
import { WRAPS } from "../../core/src/index.ts";
import type { DiagTransport } from "../../core/src/index.ts";
import { DEFAULT_CAP, SIM_LIGHT_MODULE, verifyChain } from "../../core/src/pro/index.ts";
import { buildTree, findNode } from "../../desktop/pro-ui/src/expert/model.ts";
import { result, rig } from "./car-faults.ts";
import type { ScenarioResult } from "./car-faults.ts";
import { expertLinkScenarios } from "./expert-link-scenarios.ts";
import { expertDataScenarios } from "./expert-data-scenarios.ts";
import { expertConsoleScenarios } from "./expert-console-scenarios.ts";
import { expertCodingScenarios } from "./expert-coding-scenarios.ts";
import { expertRulesScenarios } from "./expert-rules-scenarios.ts";

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).toUpperCase().padStart(2, "0")).join(" ");

/** Open the sim car: the tree lists the light module (our stand-in for the body module) and the log shows the scan as tx and rx. */
export async function expertOpenSimCar(): Promise<ScenarioResult> {
  const r = result("expert: open the simulated car, tree and log");
  const x = rig();
  try {
    const v = await x.s.vehicle();
    r.runs++;
    const tree = buildTree(v as unknown as Parameters<typeof buildTree>[0]);
    const id = `mod:${SIM_LIGHT_MODULE.toString(16).toUpperCase().padStart(2, "0")}`;
    const n = findNode(tree, id);
    if (!n) r.problems.push(`the tree has no ${id} (the light module the sim stands in for the body module with)`);
    else if ((n.children?.length ?? 0) !== 7) r.problems.push(`${id} has ${n.children?.length} children, wanted 7`);
    const log = x.s.logRead(0);
    const tx = log.entries.filter((e) => e.dir === "tx").length;
    const rx = log.entries.filter((e) => e.dir === "rx").length;
    r.notes.push(`${v.modules.length} modules, ${tx} tx, ${rx} rx`);
    if (tx === 0 || rx === 0) r.problems.push("the scan left no frames in the log");
    if (log.entries.some((e) => e.changes)) r.problems.push("a look-only scan logged a frame that changes the car");
    if (!log.chainOk) r.problems.push("the hash chain is broken after a scan");
    if (!log.entries.some((e) => e.target === SIM_LIGHT_MODULE && e.dir === "rx")) r.problems.push("no reply from the light module in the log");
  } finally {
    x.cleanup();
  }
  return r;
}

/** A coding job unlocks the module with a seed and a key. Neither may appear in the log, and the chain must hold. */
export async function expertUnlockRedacted(): Promise<ScenarioResult> {
  const r = result("expert: unlock data never reaches the log");
  const x = rig();
  try {
    const secrets: string[] = [];
    const inner = (x.s as unknown as { link: DiagTransport }).link;
    const tap: DiagTransport & { readonly [WRAPS]: DiagTransport } = {
      name: inner.name,
      [WRAPS]: inner,
      open: () => inner.open(),
      close: () => inner.close(),
      request: async (t, d, ms) => {
        const resp = await inner.request(t, d, ms);
        // What the car and we said in the unlock exchange, beyond the two header bytes.
        if (d[0] === 0x27 && d.length > 2) secrets.push(hex(d.subarray(2)));
        if (resp[0] === 0x67 && resp.length > 2) secrets.push(hex(resp.subarray(2)));
        return resp;
      },
    };
    (x.s as unknown as { link: DiagTransport }).link = tap;
    const plan = await x.s.codingPlan("drl-night-dim", 2);
    if (!plan.proposal) throw new Error(`setup: ${plan.job.reason}`);
    const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
    r.runs++;
    const log = x.s.logRead(0);
    const text = log.entries.map((e) => `${e.hex}|${e.decode}`).join("\n");
    r.notes.push(`${done.job.state}, ${secrets.length} secrets seen on the wire, ${log.entries.length} log lines`);
    if (secrets.length === 0) r.problems.push("the job never unlocked, so this scenario proves nothing");
    for (const s of secrets) if (s.length >= 5 && text.includes(s)) r.problems.push(`unlock data ${s.length / 3 + 1 / 3} bytes long is in the log`);
    if (!log.entries.some((e) => e.changes)) r.problems.push("the write is not marked as changing the car");
    if (!log.chainOk) r.problems.push("the chain is broken after a job");
  } finally {
    x.cleanup();
  }
  return r;
}

/** A link that drops, answers late or goes silent: the log holds error lines, the chain holds, nothing throws from the logger. */
export async function expertBadLink(): Promise<ScenarioResult> {
  const r = result("expert: lost and late frames are in the log, the chain holds");
  for (const [name, faults] of [
    ["dies after 12 requests", { dieAtRequest: 12 }],
    ["every 5th request lost", { timeoutAt: new Set(Array.from({ length: 40 }, (_, i) => i * 5 + 3)) }],
    ["a stale reply at 9", { staleAt: 9 }],
    ["a reply held back at 7", { swapAt: 7 }],
  ] as const) {
    const x = rig(faults);
    try {
      await x.s.vehicle().catch(() => undefined);
      r.runs++;
      const log = x.s.logRead(0);
      const errs = log.entries.filter((e) => e.dir === "err").length;
      r.notes.push(`${name}: ${log.entries.length} lines, ${errs} errors`);
      if (!log.chainOk) r.problems.push(`${name}: chain broken`);
      if (errs === 0 && name !== "a stale reply at 9") r.problems.push(`${name}: no error line in the log`);
      const seqs = log.entries.map((e) => e.seq);
      if (seqs.some((s, i) => i > 0 && s !== seqs[i - 1]! + 1)) r.problems.push(`${name}: a gap in the numbering`);
    } finally {
      x.cleanup();
    }
  }
  return r;
}

/** Many reads: the log stops at its cap, counts what fell off, and what is kept still verifies from its anchor. */
export async function expertRingCap(): Promise<ScenarioResult> {
  const r = result("expert: the log never grows past its cap");
  const x = rig();
  try {
    let guard = 0;
    while (x.s.frames.dropped === 0 && guard++ < 600) await x.s.faults(0x12);
    r.runs = guard;
    for (let i = 0; i < 20; i++) await x.s.faults(0x12);
    const f = x.s.frames;
    r.notes.push(`${f.count} kept, ${f.dropped} dropped, cap ${f.cap}`);
    if (f.dropped === 0) r.problems.push("the cap was never reached in 600 reads");
    if (f.count > DEFAULT_CAP) r.problems.push(`${f.count} entries kept, cap is ${DEFAULT_CAP}`);
    if (!verifyChain(f.all(), f.start).ok) r.problems.push("what is left does not verify from its anchor");
    if (!x.s.logRead(0).chainOk) r.problems.push("the channel says the chain is broken");
    // A reader that keeps up sees every entry once, in order, across the cut.
    const seen: number[] = [];
    let since = 0;
    for (let i = 0; i < 20; i++) {
      const page = x.s.frames.since(since, 500);
      if (!page.length) break;
      seen.push(...page.map((e) => e.seq));
      since = page[page.length - 1]!.seq;
    }
    if (seen.some((s, i) => i > 0 && s !== seen[i - 1]! + 1)) r.problems.push("paging through the log skipped or repeated an entry");
  } finally {
    x.cleanup();
  }
  return r;
}

export const expertScenarios = { expertOpenSimCar, expertUnlockRedacted, expertBadLink, expertRingCap, ...expertLinkScenarios, ...expertDataScenarios, ...expertConsoleScenarios, ...expertCodingScenarios, ...expertRulesScenarios };
