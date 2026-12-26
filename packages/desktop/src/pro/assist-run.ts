/**
 * The assisted job, wired to the Pro session. The order of the stages, the stepper and the report are in
 * the core (`assist.ts`). This file only hands the core the session's own jobs as ports: the review
 * job, the write job, the put-back job and recovery. It adds no way to write that the session did not
 * already have, and it takes nothing the owner has not already switched on (Real car mode, the F-series
 * answer, "I will test this on my car").
 */
import { verifyBackupHash } from "../../../core/src/index.ts";
import type { Backup } from "../../../core/src/index.ts";
import {
  AssistRefusal, AssistTracker, PRO_CAR_VIN, PRO_ENGINE, REPORT_TONE, STAGES, answerAssist, buildAssistReport, featureNeedsAck, featuresFor, packFor, runAssist, runProtocol,
} from "../../../core/src/pro/index.ts";
import type { AssistPorts, AssistRun, AssistView, CarHolds, ProFeature, ReviewResult } from "../../../core/src/pro/index.ts";
export type { AssistView };
import { IpcRejected } from "./contract.ts";
import type { CodingProposal } from "./coding.ts";
import type { ProSession } from "./session.ts";

export interface AssistStartArgs {
  value: number;
  name: string;
  ack: boolean;
  /** Test the write path with the module's own value. The change itself is never sent. */
  canaryOnly?: boolean;
}

const NOTHING = "Nothing is running.";
const hex = (b: Uint8Array | number[]): string => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

interface Ctx {
  feature: ProFeature;
  did: number;
  value: number;
  name: string;
  ack: boolean;
  canaryOnly: boolean;
  from: string;
  to: string;
  proposal?: CodingProposal;
  backup?: Backup;
  originalHex?: string;
  intendedHex?: string;
  /** Which car and adapter the job identified. Every later read must still be this one. */
  carKey?: string;
}

interface Live {
  tracker: AssistTracker;
  startedAt: string;
  stop: boolean;
  finished: boolean;
  /** An answer or a put-back is going on. One at a time. */
  busy: boolean;
  result?: AssistRun;
  ports?: AssistPorts;
}

/** One assisted job at a time per session. */
export class AssistService {
  private readonly s: ProSession;
  private live: Live | undefined;
  /** The idle screen asks "what does the module hold now" at most this often, so a screen left open does not keep reading the car. */
  private current: { at: number; label: string; error: boolean; key: string } | undefined;

  constructor(s: ProSession) {
    this.s = s;
  }

  /* ------------------------------------------------------------------ what the window sees */

  async view(): Promise<AssistView> {
    const l = this.live;
    const tracker = l?.tracker ?? new AssistTracker();
    const stages = tracker.views();
    const active = !!l && !l.finished;
    const cur = tracker.current;
    return {
      active,
      finished: !!l?.finished,
      startedAt: l?.startedAt ?? null,
      stages,
      current: active ? (cur ?? null) : null,
      doing: active && cur ? (STAGES.find((x) => x.id === cur)?.doing ?? "") : "",
      stop: { requested: !!l?.stop, note: l?.stop && active ? "Stopping. Writing is off. A saved copy that is already going back finishes first, because stopping half way would leave the module in between." : "" },
      report: l?.result?.report ?? null,
      // While an answer or put-back is going on, the idle screen must not read the module alongside the write.
      ready: active || l?.busy ? this.emptyReady() : await this.ready(),
    };
  }

  private emptyReady(): AssistView["ready"] {
    return { feature: null, values: [], current: "", needsAck: false, ackText: "", why: "A job is running." };
  }

  private async ready(): Promise<AssistView["ready"]> {
    const f = featuresFor(this.s.adapter)[0];
    if (!f) return { feature: null, values: [], current: "", needsAck: false, ackText: "", why: "No feature is available for this adapter." };
    const opt = packFor(f).coding.find((o) => o.id === f.optionId);
    const st = this.s.status();
    let why = this.gateWhy();
    const key = `${st.stage}|${st.vin}|${st.connected}`;
    const c = this.current;
    // A real car that is not connected, or not switched on, is not read at all.
    if (!(c && c.key === key && Date.now() - c.at < 30_000) && (st.stage !== "car" || st.connected)) {
      let label = "";
      let error = false;
      try {
        const cur = (await this.s.codingList()).find((x) => x.id === f.id)?.current;
        if (cur && "label" in cur) label = cur.label;
        else error = true;
      } catch {
        error = true;
      }
      this.current = { at: Date.now(), label, error, key };
    }
    const cached = this.current && this.current.key === key ? this.current : undefined;
    const current = cached?.label ?? "";
    if (cached?.error && !why) why = st.stage === "car" ? "The module did not give its block. The layout may be wrong for this car." : "The module did not answer.";
    return {
      feature: { id: f.id, name: f.name, module: f.module.role, what: f.what },
      values: opt?.values ?? [],
      current,
      needsAck: featureNeedsAck(f),
      ackText: "I will test this on my car",
      why,
    };
  }

  /** The owner's switches, as the session already holds them. Empty when all are as needed. */
  private gateWhy(): string {
    const st = this.s.status();
    if (st.stage === "car") {
      if (!st.connected) return "Not connected to a car. Connect over ENET first.";
      if (!st.realCarMode) return "Real car mode is off. Switch it on from the Car page. That stays your decision.";
      if (!st.fSeriesConfirmed || !st.bodyModuleFound) return "The car is not confirmed as an F-series with an answering body module.";
    }
    if (st.stoppedWrites.length > 0) return "A put-back was stopped on purpose and is still open. Close it first.";
    return "";
  }

  /* ------------------------------------------------------------------ Stop */

  /** Writing off now, and the run ends at the next safe point. Always answers. */
  stop(): { ok: true; stopping: boolean; message: string } {
    const l = this.live;
    if (!l || l.finished) return { ok: true, stopping: false, message: NOTHING };
    l.stop = true;
    const d = this.s.disarm();
    const c = d.disarmed ? undefined : this.s.cancel();
    const inner = d.disarmed ? d.message : (c?.message ?? "");
    const idle = !!c && !c.stopping && c.message === NOTHING;
    return {
      ok: true,
      stopping: true,
      message: idle || inner === "" ? "Stopping before the next stage. Nothing more will be sent." : inner,
    };
  }

  /* ------------------------------------------------------------------ start and answer */

  async start(a: AssistStartArgs): Promise<AssistView> {
    if (this.live && (!this.live.finished || this.live.busy)) throw new IpcRejected("An assisted job is running. Stop it or wait for it to finish.");
    if (this.live?.result?.report.end === "needs-answer") throw new IpcRejected("The last job asked a question that is still open. Answer it (keep the change or put the saved copy back) before starting another job.");
    this.s.assistGate();
    const f = featuresFor(this.s.adapter)[0];
    if (!f) throw new IpcRejected("No feature is available for this adapter.");
    const opt = packFor(f).coding.find((o) => o.id === f.optionId);
    const label = opt?.values?.find((v) => v.raw === a.value)?.label;
    if (label === undefined) throw new IpcRejected("assist-start: that value is not on the list for this feature");
    this.current = undefined;
    const tracker = new AssistTracker();
    const live: Live = { tracker, startedAt: new Date().toISOString(), stop: false, finished: false, busy: true };
    this.live = live;
    const ctx: Ctx = { feature: f, did: opt?.block.did ?? 0, value: a.value, name: a.name, ack: a.ack, canaryOnly: a.canaryOnly === true, from: "", to: label };
    const ports = this.ports(ctx, live);
    live.ports = ports;
    this.s.watch({ step: (phase, rec) => tracker.step(phase, rec), engine: (ev) => tracker.engine(ev) });
    this.s.note("assist_start", { feature: f.id, value: a.value, adapter: this.s.adapter.id });
    this.s.holdForAssist(true);
    try {
      // The whole job runs inside the protocol runner: its post-flight and clean-up fire even when a stage throws,
      // and it keeps the plain record of every error and retry that goes into the report below.
      const d = await runProtocol({
        kind: "coding",
        label: "Assisted job",
        run: () => runAssist(ports, tracker),
        cleanups: [{ name: "writing switched off", run: () => void this.s.disarm() }],
      });
      if (!d.ok) throw d.error;
      live.result = d.value as AssistRun;
      const trouble = d.happened.errors > 0 || d.happened.retries > 0;
      if (trouble) live.result.report.lines.push("What went wrong along the way, and what the app did about it:", ...d.happened.lines.slice(1, 9).map((l) => `- ${l}`));
    } catch (e) {
      // A bug must still end with an honest report: read the module if possible, claim nothing else.
      const holds = await ports.holds().catch((): CarHolds => "unreadable");
      try {
        this.s.disarm();
      } catch {
        // Writing is already off.
      }
      const sent = tracker.writeStarted || tracker.sentFrames > 0;
      tracker.fail(tracker.failedStage() ?? tracker.current ?? "identify", e instanceof Error ? e.message : String(e));
      tracker.close();
      const report = buildAssistReport({ module: f.module.role, from: ctx.from, to: ctx.to, holds: ctx.originalHex ? holds : "not-read", wroteToCar: sent, stoppedByOwner: live.stop, canaryOnly: ctx.canaryOnly, openWrites: this.s.status().unfinishedWrites, ...(ctx.originalHex ? {} : { refusal: `The assisted job hit an unexpected error: ${e instanceof Error ? e.message : String(e)}` }), write: { jobId: "", title: "", state: "aborted", reason: `The assisted job hit an unexpected error: ${e instanceof Error ? e.message : String(e)}`, steps: [] } });
      tracker.reported("failed", report.headline);
      live.result = { report };
    } finally {
      this.s.watch();
      this.s.holdForAssist(false);
      live.finished = true;
      live.busy = false;
    }
    return this.view();
  }

  /** The owner's answer to a yellow result, or the one-click put-back after a good job. */
  async answer(choice: "keep" | "put-back"): Promise<AssistView> {
    const l = this.live;
    if (!l || !l.finished || !l.result || !l.ports) throw new IpcRejected("There is nothing to answer.");
    if (l.busy) throw new IpcRejected("An answer is already being carried out.");
    const end = l.result.report.end;
    if (end !== "needs-answer" && end !== "done") throw new IpcRejected("There is nothing to answer.");
    this.s.assistGate();
    l.busy = true;
    l.stop = false;
    this.s.holdForAssist(true);
    this.s.watch({ step: (phase, rec) => l.tracker.step(phase, rec) });
    try {
      this.current = undefined;
      l.result = await answerAssist(l.ports, l.result, choice);
      l.tracker.reported(REPORT_TONE[l.result.report.end], l.result.report.headline);
    } finally {
      this.s.watch();
      this.s.holdForAssist(false);
      l.busy = false;
    }
    return this.view();
  }

  /* ------------------------------------------------------------------ the ports */

  private ports(c: Ctx, live: Live): AssistPorts {
    const s = this.s;
    const tracker = live.tracker;
    const block = async (): Promise<string> => {
      // A read of a different car or adapter than the one identified is never taken as this car's answer.
      if (c.carKey !== undefined && s.carKey !== c.carKey) throw new Error("The connection changed to another car or adapter. The module was not read.");
      return s.readBlock(c.feature.id);
    };
    return {
      mode: c.canaryOnly ? "canary" : "change",
      identify: async () => {
        const f = c.feature;
        const st = s.status();
        if (st.stage === "car") {
          if (!st.connected) throw new AssistRefusal("Not connected to a car. Connect over ENET first.");
          if (!st.realCarMode) throw new AssistRefusal("Real car mode is off. Switch it on from the Car page first. That stays your decision, the assisted job never switches it on.");
          if (!st.fSeriesConfirmed) throw new AssistRefusal("The car is not confirmed as an F-series. Real car mode needs that answer.");
          if (!st.bodyModuleFound) throw new AssistRefusal("The body module (FEM) did not answer the scan, so this may not be an F-series car.");
          if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(st.vin)) throw new AssistRefusal("The car's number was not read. Is the ignition on?");
        }
        if (featureNeedsAck(f) && !c.ack) throw new AssistRefusal(`This entry is unverified. Nobody has checked it on a real car. Tick "I will test this on my car" to go on.`);
        const vin = st.stage === "car" ? st.vin : PRO_CAR_VIN;
        const engine = await s.faults(PRO_ENGINE);
        if (!engine.answered) throw new AssistRefusal("The engine computer did not answer. Check the ignition and the cable.");
        const mod = await s.faults(f.module.address);
        if (!mod.answered) throw new AssistRefusal(`${f.module.role} did not answer, so it cannot be identified.`);
        const cur = (await s.codingList()).find((x) => x.id === f.id)?.current;
        c.from = cur && "label" in cur ? cur.label : "";
        c.carKey = s.carKey;
        return { summary: `Car ending ${vin.slice(-6)}. ${f.module.role} and the engine computer answered.`, unfinished: st.unfinishedWrites, stopped: st.stoppedWrites.length };
      },

      recoverUnfinished: async () => {
        const r = await s.asAssist(() => s.recover());
        const n = r.length;
        // Recovery can leave a write open (its saved copy is missing, or it is for another module). Only the journal says whether anything is still open.
        const left = s.status().unfinishedWrites;
        if (left > 0) return { ok: false, message: `${left} earlier ${left === 1 ? "write is" : "writes are"} still open and the app could not finish ${left === 1 ? "it" : "them"} (its saved copy may be missing). Nothing more was sent. Do not drive or code. Take the car to someone with a proper BMW tool and keep the app's folder.` };
        if (n === 0) return { ok: true, message: "There was nothing to finish." };
        // Say what the module holds now, from a read. Recovery can also find an earlier change complete and leave it on the car.
        let now = "The module could not be read afterwards, so what it holds is not confirmed.";
        try {
          const cur = (await s.codingList()).find((x) => x.id === c.feature.id)?.current;
          if (cur && "label" in cur) now = `The module now holds "${cur.label}", read just now.`;
        } catch {
          // The message above stands.
        }
        const states = r.map((x) => x.state.toLowerCase().replace("_", " "));
        const kept = r.some((x) => /commit/i.test(x.state)) ? " An earlier change was found complete on the car, so it stays on." : "";
        return { ok: true, message: `Finished ${n} earlier ${n === 1 ? "write" : "writes"}: ${states.join(", ")}.${kept} ${now} Read the car again before the next job.` };
      },

      review: async (): Promise<ReviewResult> => {
        const r = await s.asAssist(() => s.codingPlan(c.feature.id, c.value, c.ack));
        const ok = r.job.state === "done" && !!r.proposal;
        if (r.proposal) {
          c.proposal = r.proposal;
          const back = (await s.vault.load(r.proposal.backupId)).payload as Backup;
          c.backup = back;
          c.originalHex = (back.dids.find((d) => d.did === c.did)?.hex ?? "").toLowerCase();
          const b = c.originalHex.match(/../g)?.map((h) => parseInt(h, 16)) ?? [];
          for (const x of r.proposal.bytes) if (x.did === c.did) b[x.offset] = x.after;
          c.intendedHex = hex(b);
          c.from = r.proposal.from.label;
          c.to = r.proposal.to.label;
        }
        return { job: r.job, ok, from: c.from, to: c.to, module: c.feature.module.role };
      },

      verifyCopies: async () => {
        const p = c.proposal;
        const b = c.backup;
        if (!p || !b) return { ok: false, detail: "There is no saved copy to check." };
        const back = (await s.vault.load(p.backupId)).payload as Backup;
        if (back.sha256 !== b.sha256 || !(await verifyBackupHash(back))) return { ok: false, detail: "The saved copy did not read back from the vault the same. Nothing was sent." };
        const extra = await s.mirror.holds("coding-backup", back);
        if (!extra) return { ok: false, detail: "The second copy outside the vault is missing or damaged. Nothing was sent." };
        let now: string;
        try {
          now = await block();
        } catch {
          return { ok: false, detail: "The module could not be read again to compare with the saved copy. Nothing was sent." };
        }
        if (now !== c.originalHex) return { ok: false, detail: "The module no longer holds what the saved copy says. Something changed it. Nothing was sent." };
        return { ok: true, detail: "Saved, read back from disk, copied outside the vault, and the module still matches it.", copies: { vaultId: p.backupId, extraCopy: s.extraCopyFolder, fingerprint: back.sha256.slice(0, 10) } };
      },

      write: async () => {
        const p = c.proposal;
        if (!p) throw new IpcRejected("There is nothing reviewed to write.");
        const r = await s.asAssist(() => s.codingApply(p.id, c.name, c.ack, c.canaryOnly));
        return { job: r.job };
      },

      holds: async (): Promise<CarHolds> => {
        const now = await block();
        if (c.originalHex === undefined || c.intendedHex === undefined) return "unreadable";
        return now === c.originalHex ? "original" : now === c.intendedHex ? "intended" : "other";
      },

      putBack: async () => {
        const p = c.proposal;
        if (!p || c.intendedHex === undefined) return { ok: false, message: "There is no saved copy to put back." };
        if (c.carKey !== undefined && s.carKey !== c.carKey) return { ok: false, message: "The connection changed to another car or adapter. Nothing was sent." };
        const r = await s.asAssist(() => s.codingUndo(p.backupId, c.feature.id, c.ack, c.intendedHex));
        return { ok: r.job.state === "done", message: r.job.reason ?? (r.job.state === "done" ? "Put back and checked." : "The put-back did not finish.") };
      },

      unfinished: () => s.status().unfinishedWrites,
      stopRequested: () => live.stop,
      disarm: () => void s.disarm(),
      log: (event, data) => s.note(event, data),
    };
  }
}

const services = new WeakMap<ProSession, AssistService>();
/** The one assisted-job service for a session. */
export function assistFor(s: ProSession): AssistService {
  let a = services.get(s);
  if (!a) services.set(s, (a = new AssistService(s)));
  return a;
}
