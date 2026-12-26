/**
 * The logging scheduler: asks for the signals of one profile, one request at a time, inside a request budget.
 *
 *  - Look only. The one request it can make is a read of one data identifier: `deps.ask(module, did)`. It has no way to name a service.
 *  - One request in flight, and never two closer than the minimum gap, so the link's own keep-alive always has room between them.
 *  - Never faster than the budget. A profile that asks for more is slowed down to fit, and the plan says so.
 *  - Slows down, never speeds up: slow replies or silence double the interval (up to 8 times) for the rest of the run.
 *  - Stops, and says why: three silent requests in a row, a signal that is refused three times in a row (that signal is dropped),
 *    the module saying busy again and again, the owner, a job that wants the car, a full file, or the end of the time.
 *  - Reports the rate it really got for each signal, not the rate that was asked for.
 *  - Never fills in a value. An answer that did not come is a sample that says so.
 */
import { LOG_BUDGET_HZ, LOG_MIN_GAP_MS, assertReadFrame, bytesNeeded, decodeValue, readFrame } from "./log-profile.ts";
import type { LogProfile, SignalDef } from "./log-profile.ts";

export type Quality = "ok" | "implausible" | "short" | "refused" | "no-answer";

export interface Sample {
  /** Milliseconds since the log started, on a clock that only goes forward. Never goes backwards. */
  ms: number;
  /** Index of the signal in the profile. */
  sig: number;
  q: Quality;
  /** The bytes after the identifier, as the module gave them, in hex. Empty when nothing came. For a refusal, the refusal code. */
  raw: string;
  /** Only when the answer could be turned into a number. */
  v?: number;
}

export type Reply = { kind: "ok"; ms: number; data: Uint8Array } | { kind: "nrc"; nrc: number; ms: number } | { kind: "timeout"; ms: number };

export type StopWhy = "done" | "stopped" | "job" | "silent" | "refused" | "busy" | "cap" | "disk" | "link" | "blocked";

export const STOP_TEXT: Record<StopWhy, string> = {
  done: "The time you chose is up.",
  stopped: "You stopped it.",
  job: "Something else needed the car, so logging stopped.",
  silent: "The car stopped answering, so logging stopped.",
  refused: "The modules refused every signal, so logging stopped.",
  busy: "A module kept saying it was busy, so logging stopped.",
  cap: "The recording reached its size limit and was stopped. Nothing was removed.",
  disk: "The recording could not be saved, so logging stopped.",
  link: "The connection to the car failed, so logging stopped.",
  blocked: "Nothing could be asked for, so logging did not start.",
};

export interface SchedDeps {
  /** One read of one identifier of one module. Must not throw for a "no" or silence. Throwing means the link is gone. */
  ask(module: number, did: number): Promise<Reply>;
  /** Milliseconds on a clock that only goes forward. */
  clock(): number;
  sleep(ms: number): Promise<void>;
  /** Something outside wants the car. Checked before every request. */
  interrupt(): StopWhy | undefined;
  /** Why a signal may not be asked at all (a protected module on a real car, a read-skip rule). Undefined means fine. */
  allow?(sig: SignalDef): string | undefined;
  /** Takes each sample. Returns a reason to stop (a full file, a disk that said no). */
  onSample(s: Sample): "cap" | "disk" | undefined;
  /** A marker for the file: a trigger fired, a signal was dropped, the pace slowed. */
  onMarker?(ms: number, text: string): void;
}

export interface SchedOptions {
  budgetHz?: number;
  minGapMs?: number;
  /** Overrides the profile's own duration. `null` is until stopped. */
  durationS?: number | null;
}

export interface SignalPlan {
  id: string;
  label: string;
  requestedHz: number;
  plannedHz: number;
  /** Set when the signal is not asked at all, with the reason. */
  skipped?: string;
}

export interface SignalStat extends SignalPlan {
  asked: number;
  ok: number;
  /** Answers that were no, silent, too short or implausible. */
  bad: number;
  /** Answered samples per second over the time the signal was being asked. This is the real rate. */
  achievedHz: number;
  /** The signal was dropped after repeated refusals. */
  dropped?: string;
}

export interface RunResult {
  stop: StopWhy;
  why: string;
  elapsedMs: number;
  /** 1 means the pace the plan set. 2 means every interval was doubled, and so on. */
  slowedBy: number;
  plan: SignalPlan[];
  stats: SignalStat[];
  requests: number;
}

const MAX_SLOW = 8;
const SLEEP_SLICE_MS = 200;

/** Works out what will really be asked: signals that are not allowed are left out, and the rest are slowed to fit the budget. */
export function planRun(profile: LogProfile, allow: SchedDeps["allow"], o: SchedOptions = {}): { plan: SignalPlan[]; scale: number; budgetHz: number; gapMs: number } {
  const gapMs = Math.max(o.minGapMs ?? LOG_MIN_GAP_MS, LOG_MIN_GAP_MS);
  const budgetHz = Math.min(o.budgetHz ?? LOG_BUDGET_HZ, 1000 / gapMs);
  const plan: SignalPlan[] = profile.signals.map((s) => {
    const why = allow?.(s);
    return { id: s.id, label: s.label, requestedHz: s.hz, plannedHz: why ? 0 : s.hz, ...(why ? { skipped: why } : {}) };
  });
  const total = plan.reduce((n, p) => n + p.plannedHz, 0);
  const scale = total > budgetHz ? budgetHz / total : 1;
  for (const p of plan) p.plannedHz = Math.round(p.plannedHz * scale * 1000) / 1000;
  return { plan, scale, budgetHz, gapMs };
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};

interface Live {
  def: SignalDef;
  idx: number;
  interval: number;
  next: number;
  asked: number;
  ok: number;
  bad: number;
  nrcRun: number;
  first: number;
  last: number;
  dropped?: string;
  fired: boolean[];
}

export async function runLog(profile: LogProfile, deps: SchedDeps, o: SchedOptions = {}): Promise<RunResult> {
  const { plan, gapMs, budgetHz } = planRun(profile, deps.allow, o);
  // The least time between two requests: the larger of the minimum gap and one budget slot. This is what makes the budget hold in every window.
  const spacing = Math.max(gapMs, 1000 / budgetHz);
  const durationMs = (o.durationS === undefined ? profile.durationS : o.durationS) === null ? Infinity : ((o.durationS === undefined ? profile.durationS : o.durationS) as number) * 1000;
  const t0 = deps.clock();
  const live: Live[] = [];
  profile.signals.forEach((def, idx) => {
    const p = plan[idx] as SignalPlan;
    if (p.skipped || p.plannedHz <= 0) return;
    // Run-time check, again, of the one request this signal can lead to.
    const frame = readFrame(def.did);
    const bad = assertReadFrame(def.module, def.did, frame);
    if (bad) {
      p.skipped = bad;
      p.plannedHz = 0;
      return;
    }
    live.push({ def, idx, interval: 1000 / p.plannedHz, next: 0, asked: 0, ok: 0, bad: 0, nrcRun: 0, first: -1, last: -1, fired: profile.triggers.map(() => false) });
  });
  // Spread the first requests over one gap each, so they do not all fall due together.
  live.forEach((l, i) => (l.next = i * spacing));

  let slowed = 1;
  let silent = 0;
  let busyNrc = 0;
  let requests = 0;
  let lastStart = -Infinity;
  let lastMs = 0;
  let stop: StopWhy = live.length === 0 ? "blocked" : "done";
  const base: number[] = [];
  const recent: number[] = [];

  const rel = () => Math.max(0, deps.clock() - t0);
  const mark = (ms: number, text: string) => deps.onMarker?.(ms, text);
  const slow = (ms: number, why: string) => {
    if (slowed >= MAX_SLOW) return;
    slowed *= 2;
    mark(ms, `Slowed down to ${Math.round(100 / slowed)} % of the planned pace: ${why}`);
  };

  while (stop === "done" && live.length > 0) {
    const out = deps.interrupt();
    if (out) {
      stop = out;
      break;
    }
    if (rel() >= durationMs) break;
    const active = live.filter((l) => !l.dropped);
    if (active.length === 0) {
      stop = "refused";
      break;
    }
    const s = active.reduce((a, b) => (b.next < a.next ? b : a));
    const wait = Math.max(s.next - rel(), lastStart + spacing * slowed - rel());
    if (wait > 0) {
      await deps.sleep(Math.min(wait, SLEEP_SLICE_MS));
      continue;
    }
    // Asked again before every request: a read-skip rule the owner saves while the log runs, or a module that is no longer allowed, takes effect now.
    const no = deps.allow?.(s.def);
    if (no) {
      s.dropped = `Not asked any more: ${no}.`;
      mark(Math.max(rel(), lastMs), `${s.def.label}: ${s.dropped}`);
      continue;
    }
    const startMs = Math.max(rel(), lastMs);
    lastStart = startMs;
    lastMs = startMs;
    requests++;
    s.asked++;
    let reply: Reply;
    try {
      reply = await deps.ask(s.def.module, s.def.did);
    } catch {
      stop = "link";
      break;
    }
    const sample = toSample(s, startMs, reply);
    if (s.first < 0) s.first = startMs;
    s.last = startMs;
    if (sample.q === "ok") s.ok++;
    else s.bad++;
    const full = deps.onSample(sample);
    if (full) {
      stop = full;
      break;
    }
    // Triggers write a marker into the file. That is all they do.
    if (sample.v !== undefined) {
      profile.triggers.forEach((t, i) => {
        if (t.signal !== s.def.id) return;
        const hit = t.when === "above" ? (sample.v as number) > t.value : (sample.v as number) < t.value;
        if (hit && !s.fired[i]) mark(startMs, t.mark);
        s.fired[i] = hit;
      });
    }
    s.next = Math.max(s.next + s.interval * slowed, rel());

    if (reply.kind === "timeout") {
      silent++;
      s.nrcRun = 0;
      if (silent >= 3) {
        stop = "silent";
        break;
      }
      if (silent >= 2) slow(startMs, "two requests in a row got no answer");
    } else {
      silent = 0;
      if (reply.kind === "nrc") {
        s.nrcRun++;
        if (reply.nrc === 0x21) {
          busyNrc++;
          slow(startMs, "a module said it was busy");
          if (busyNrc >= 3) {
            stop = "busy";
            break;
          }
        }
        if (s.nrcRun >= 3) {
          s.dropped = `The module refused it ${s.nrcRun} times in a row (code 0x${reply.nrc.toString(16).toUpperCase().padStart(2, "0")}), so it was not asked again.`;
          mark(startMs, `${s.def.label}: ${s.dropped}`);
        }
      } else {
        s.nrcRun = 0;
        // Slow replies slow the whole log: the median of the last five against the median of the first five.
        if (base.length < 5) base.push(reply.ms);
        else {
          recent.push(reply.ms);
          if (recent.length > 5) recent.shift();
          if (recent.length === 5 && median(recent) > Math.max(60, 2 * median(base))) {
            slow(startMs, "replies got slower");
            recent.length = 0;
          }
        }
      }
    }
  }

  const elapsedMs = Math.round(rel());
  const stats: SignalStat[] = profile.signals.map((def, idx) => {
    const p = plan[idx] as SignalPlan;
    const l = live.find((x) => x.idx === idx);
    if (!l) return { ...p, asked: 0, ok: 0, bad: 0, achievedHz: 0 };
    const span = Math.max(l.last - l.first, 0) / 1000;
    return { ...p, asked: l.asked, ok: l.ok, bad: l.bad, achievedHz: l.ok > 1 && span > 0 ? Math.round(((l.ok - 1) / span) * 1000) / 1000 : 0, ...(l.dropped ? { dropped: l.dropped } : {}) };
  });
  return { stop, why: STOP_TEXT[stop], elapsedMs, slowedBy: slowed, plan, stats, requests };
}

function toSample(l: Live, ms: number, r: Reply): Sample {
  const base = { ms, sig: l.idx };
  if (r.kind === "timeout") return { ...base, q: "no-answer", raw: "" };
  if (r.kind === "nrc") return { ...base, q: "refused", raw: r.nrc.toString(16).toUpperCase().padStart(2, "0") };
  const raw = Array.from(r.data, (b) => b.toString(16).toUpperCase().padStart(2, "0")).join("");
  if (r.data.length < bytesNeeded(l.def.decode)) return { ...base, q: "short", raw };
  const d = decodeValue(l.def.decode, r.data);
  if (!d.ok) return { ...base, q: "short", raw };
  return { ...base, q: d.implausible ? "implausible" : "ok", raw, v: d.value };
}
