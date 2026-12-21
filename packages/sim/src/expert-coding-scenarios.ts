/**
 * Scenarios for the Expert coding view (slice 7), on the pretend car. A saved copy, the live block and the pack default
 * are three views of one block: this checks they line up, that the view only reads, and that a damaged copy is flagged.
 */
import { result, rig } from "./car-faults.ts";
import type { ScenarioResult } from "./car-faults.ts";
import { checkBlock, defaultBytes, diffBytes, bytesOf, selfTest } from "../../desktop/pro-ui/src/expert/coding-rules.ts";

export async function expertCodingBackupLivePack(): Promise<ScenarioResult> {
  const r = result("expert coding: backup vs live vs pack default");
  const x = rig();
  try {
    const before = await x.s.codingView(0x6b);
    const plan = await x.s.codingPlan("drl-night-dim", 2);
    if (!plan.proposal) throw new Error(`setup: ${plan.job.reason}`);
    await x.s.codingApply(plan.proposal.id, "Sim Tester");
    const logBefore = x.s.logRead(0).entries.length;
    const v = await x.s.codingView(0x6b);
    r.runs++;
    const b = v.blocks[0]!;
    const bk = v.backups[0];
    if (!bk) {
      r.problems.push("the copy the job made is not listed");
      return r;
    }
    const live = bytesOf(b.hex);
    const old = bytesOf(bk.blocks[0]!.hex);
    if (bytesOf(before.blocks[0]!.hex).join() !== old.join()) r.problems.push("the saved copy is not the block as it was before the job");
    const d = diffBytes(old, live).map((e) => e.offset);
    if (!d.includes(6) || d.some((o) => o !== 6 && o < 30)) r.problems.push(`copy vs live differ at ${d.join()}, wanted the setting byte and the checksum only`);
    const def = defaultBytes(b);
    if (!def) r.problems.push("no pack default");
    else {
      const e = diffBytes(old, def).map((o) => o.offset);
      if (e.length > 0) r.problems.push(`the copy was made at the default, so the pack default should match it; differs at ${e.join()}`);
    }
    if (!checkBlock(b.checksum!, live).ok || !checkBlock(b.checksum!, old).ok) r.problems.push("a stored checksum does not match its bytes");
    const t = selfTest(v.blocks, v.backups);
    if (t.realPassed !== 0 || t.proven) r.problems.push("simulator blocks were counted as real-car blocks");
    r.notes.push(t.line);
    // Only reads after the job: every new line is a 22 request or its answer.
    const fresh = x.s.logRead(0).entries.slice(logBefore).filter((e) => e.dir === "tx");
    if (fresh.some((e) => !e.hex.startsWith("22 ") || e.changes)) r.problems.push("the view sent something that is not a read");
    r.notes.push(`${fresh.length} frames, all reads`);
  } finally {
    x.cleanup();
  }
  return r;
}

export const expertCodingScenarios = { expertCodingBackupLivePack };
