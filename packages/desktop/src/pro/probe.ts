// The look loop behind the data browser and the probe. It asks for data identifiers one at a time, never faster than the
// rate limit, and stops on the first condition in did-rules.ts. Look only: the one request it can make is a read of one
// identifier, and the caller hands that request in. The loop has no way to name another service.
import { PROBE, createJudge, gapWait } from "../../pro-ui/src/expert/did-rules.ts";
import type { DidRead, Outcome, PackDid, StopReason } from "../../pro-ui/src/expert/did-rules.ts";

/** What one read of one identifier gave. `hex` is the data after the identifier, on success. */
export type Answer = Outcome & { hex?: string; name?: string };

export interface LookDeps {
  /** One read of one identifier. It must not throw for a module that says no or stays silent. */
  ask(did: number): Promise<Answer>;
  /** Pending frames the link has counted so far, ever. Only the rise during this run matters. */
  pending(): number;
  /** Milliseconds on a clock that only goes forward. */
  clock(): number;
  sleep(ms: number): Promise<void>;
  /** Something outside wants the car: the owner pressed stop, or a job needs it. */
  interrupt(): StopReason | undefined;
  /** Skip an identifier without asking, with the reason. Used for the single-read policy. */
  skip?(did: number): string | undefined;
  /** Pack facts for a successful read. */
  packOf?(did: number): PackDid | undefined;
}

export interface LookResult {
  reads: DidRead[];
  stopped: StopReason | "done";
  /** Number of identifiers asked (skipped ones are not asked). */
  asked: number;
  ms: number;
}

export async function runLooks(d: LookDeps, dids: readonly number[], o: { maxRunMs?: number; minGapMs?: number } = {}): Promise<LookResult> {
  const judge = createJudge();
  const t0 = d.clock();
  const pending0 = d.pending();
  const maxRun = o.maxRunMs ?? PROBE.maxRunMs;
  const minGap = o.minGapMs ?? PROBE.minGapMs;
  const reads: DidRead[] = [];
  let last: number | undefined;
  let asked = 0;
  let stopped: LookResult["stopped"] = "done";
  for (const did of dids) {
    const out = d.interrupt();
    if (out) {
      stopped = out;
      break;
    }
    if (d.clock() - t0 > maxRun) {
      stopped = "time";
      break;
    }
    const why = d.skip?.(did);
    if (why) {
      reads.push({ did, ok: false, kind: "skipped", why });
      continue;
    }
    const wait = gapWait(last, d.clock(), minGap);
    if (wait > 0) await d.sleep(wait);
    last = d.clock();
    const a = await d.ask(did);
    asked++;
    const ms = Math.round(a.ms * 10) / 10;
    const pack = d.packOf?.(did);
    if (a.kind === "ok") reads.push({ did, ok: true, hex: a.hex ?? "", ms, ...(pack ? { pack } : {}) });
    else if (a.kind === "nrc") reads.push({ did, ok: false, kind: "nrc", nrc: a.nrc, name: a.name ?? "unknown", ms });
    else reads.push({ did, ok: false, kind: "timeout", ms });
    const stop = judge.next(a, Math.max(0, d.pending() - pending0));
    if (stop) {
      stopped = stop;
      break;
    }
  }
  return { reads, stopped, asked, ms: Math.round((d.clock() - t0) * 10) / 10 };
}
