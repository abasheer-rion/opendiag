import { createBackup } from "../backup.ts";
import { ClearingClient } from "../client-clear.ts";
import { clearSpec } from "./ceiling.ts";
import type { GrantSpec } from "./ceiling.ts";
import type { BackupMirror } from "./mirror.ts";
import { Disarmed } from "./safe-link.ts";
import type { ArmedLink } from "./safe-link.ts";
import { DiagClient } from "../client.ts";
import { sha256Hex } from "../backup.ts";
import { NegativeResponse } from "../uds.ts";
import { TimeoutError } from "../util.ts";
import type { ModuleRow } from "../vehicles.ts";
import { moduleLabel } from "../dtc-detail.ts";
import { checklistStep } from "./checklist.ts";
import { clearPostList, inList, jobChecks, preList } from "./lists.ts";
import type { JobEnv } from "./lists.ts";
import { readModuleFaults } from "./faults.ts";
import type { FaultRow, ModuleFaults } from "./faults.ts";
import { assertWritesEnabled, protectionOf } from "./gate.ts";
import type { ProAdapter, WriteMode } from "./gate.ts";
import { CheckFailed, JobRunner, NothingSent } from "./jobs.ts";
import type { JobLog, JobReport, RunOptions, Step } from "./jobs.ts";
import { ADAPTATIONS, SIM_MODULES } from "./sim-car.ts";
import type { Adaptation } from "./sim-car.ts";
import type { Vault } from "./vault.ts";

/** Shown when clearing is armed, and in the plan. Plain on purpose. */
export const CLEAR_CANNOT_UNDO =
  "This cannot be undone. The codes are erased from the module. A verified list of what was there is saved first, but nothing can put the codes back.";

/** Where an armed link for clearing comes from. The session owns it, so Stop and Cancel can switch it off. */
export interface ClearArmer {
  clear(spec: GrantSpec): ArmedLink;
}

export type ClearScope = { kind: "module"; address: number } | { kind: "car" };

export interface ClearDeps {
  adapter: ProAdapter;
  /** The owner's Real car mode switch. Missing means off. */
  mode?: WriteMode;
  /** Runs before every step. Throws to stop the job (Real car mode switched off, car not confirmed). */
  guard?: () => void;
  /** Learned values to save first. Defaults to the simulator's. A real car has none known: the fault snapshot is its copy. */
  adaptations?: readonly Adaptation[];
  /** Made-up modules that count as unprotected. Defaults to the simulator's. Must be empty for a real car. */
  simModules?: ReadonlySet<number>;
  /** Read-only link: used for every look at the car. */
  reader: DiagClient;
  /** The only source of a link that may send a clear. It passes the hard ceiling and has a time limit. */
  armer: ClearArmer;
  /** A second copy of the fault snapshot, outside the vault. Missing means no second copy (tests of the plan alone). */
  mirror?: BackupMirror;
  vault: Vault;
  vin: string;
  rows: readonly ModuleRow[];
  /** Modules to consider, in order. */
  addresses: readonly number[];
  engine: number;
  log?: JobLog;
  now?: () => Date;
  /** Where check results are saved: a vault of their own, so the backup list stays only backups. */
  checklistVault?: Vault;
  /** The guarded link, clocks and adapter identity the checklists use. */
  env?: JobEnv;
  /** The owner pressed Cancel. Honoured between steps. */
  signal?: AbortSignal;
}

export interface PlanModule {
  address: number;
  name: string;
  answered: boolean;
  faults: FaultRow[];
  willClear: boolean;
  /** Plain reason when it will be left alone. */
  skip?: string;
}

export interface ClearPlan {
  id: string;
  scope: ClearScope;
  mode: "clear" | "hard-clear";
  title: string;
  modules: PlanModule[];
  /** Plain lines for the confirm screen. */
  lines: string[];
  warning?: string;
  /** Plain "cannot be undone" wording. Shown when clearing is armed, so it is never missed. */
  cannotUndo?: string;
  /** Set when nothing can be done. Shown instead of a confirm button. */
  refused?: string;
}

export type CodeOutcome = "cleared" | "came-back" | "not-clearable" | "new" | "did-not-answer" | "skipped" | "refused";

export interface CodeResult {
  code: string;
  text: string;
  outcome: CodeOutcome;
  note: string;
}

export interface ModuleResult {
  address: number;
  name: string;
  state: "cleared" | "partly" | "came-back" | "skipped" | "did-not-answer" | "refused";
  codes: CodeResult[];
  note?: string;
}

export interface ClearReport {
  mode: ClearPlan["mode"];
  reason: string;
  headline: string;
  lines: string[];
  modules: ModuleResult[];
  counts: Record<CodeOutcome, number>;
  /** Learned values are not touched by a clear. This says whether they still match the saved copy. */
  adaptationsUntouched: boolean;
  savedBefore: string;
}

export interface ClearRun {
  job: JobReport;
  report?: ClearReport;
}

const hex2 = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");
export const nameOf = (a: number, rows: readonly ModuleRow[], sims: ReadonlySet<number> = SIM_MODULES): string => {
  if (sims.has(a)) return "Light module (simulated)";
  const p = protectionOf(a, rows, sims);
  return p.name === moduleLabel(a) ? `Module ${hex2(a)}` : p.name;
};

/** Why a module may never be cleared, or undefined. The one rule behind both the plan and the permission. */
export function clearBlockedReason(address: number, rows: readonly ModuleRow[], sims: ReadonlySet<number>): string | undefined {
  const p = protectionOf(address, rows, sims);
  return p.protected ? (p.reason ?? "Read only.") : undefined;
}

/** The codes of a snapshot, for comparing two reads: which codes, not the moving status bits. */
const codeKey = (m: ModuleFaults[]): string => JSON.stringify(m.map((x) => [x.address, x.answered, x.faults.map((f) => `${f.code}${f.permanent ? "!" : ""}`).sort()]));

async function readAll(c: DiagClient, addrs: readonly number[], records: boolean): Promise<ModuleFaults[]> {
  const out: ModuleFaults[] = [];
  for (const a of addrs) out.push(await readModuleFaults(c, a, { records }));
  return out;
}

async function planId(scope: ClearScope, mods: readonly ModuleFaults[]): Promise<string> {
  const key = JSON.stringify({ scope, m: mods.map((m) => [m.address, m.answered, m.faults.map((f) => `${f.code}:${f.status}`)]) });
  return (await sha256Hex(new TextEncoder().encode(key))).slice(0, 16);
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Read-only. Works out what a clear would touch and what it would leave alone. */
export async function planClear(d: ClearDeps, scope: ClearScope): Promise<ClearPlan> {
  const addrs = scope.kind === "car" ? d.addresses : [scope.address];
  const sims = d.simModules ?? SIM_MODULES;
  const mods = await readAll(d.reader, addrs, false);
  const modules: PlanModule[] = mods.map((m) => {
    const p = protectionOf(m.address, d.rows, sims);
    const base = { address: m.address, name: nameOf(m.address, d.rows, sims), answered: m.answered, faults: m.faults };
    if (!m.answered) return { ...base, willClear: false, skip: "Did not answer" };
    if (p.protected) return { ...base, willClear: false, skip: p.reason ?? "Read only" };
    if (m.faults.length === 0) return { ...base, willClear: false, skip: "Nothing stored" };
    return { ...base, willClear: true };
  });
  const mode = scope.kind === "car" ? "hard-clear" : "clear";
  const targets = modules.filter((m) => m.willClear);
  const codes = targets.reduce((n, m) => n + m.faults.length, 0);
  const permanent = targets.reduce((n, m) => n + m.faults.filter((f) => f.permanent).length, 0);
  const lines: string[] = [];
  let refused: string | undefined;
  if (targets.length === 0) {
    const only = modules[0];
    refused = scope.kind === "module" && only?.skip ? only.skip : "Nothing to clear.";
  } else {
    lines.push(`Clears ${plural(codes - permanent, "code")} in ${targets.map((m) => m.name).join(", ")}.`);
    if (permanent > 0) lines.push(`${plural(permanent, "permanent emissions code")} cannot be cleared. The car removes them itself.`);
    const left = modules.filter((m) => !m.willClear && m.skip && m.skip !== "Nothing stored" && m.skip !== "Did not answer");
    if (left.length > 0) lines.push(`Left alone, read only: ${left.map((m) => m.name).join(", ")}.`);
    const silent = modules.filter((m) => m.skip === "Did not answer");
    if (silent.length > 0) lines.push(`Did not answer: ${silent.map((m) => m.name).join(", ")}.`);
    lines.push("A saved copy of every code and learned value is made first, and checked.");
    lines.push(CLEAR_CANNOT_UNDO);
    if (mode === "hard-clear") lines.push("Also erases the history saved with each code, and the readiness tests start again.");
  }
  const plan: ClearPlan = {
    id: await planId(scope, mods),
    scope,
    mode,
    title: mode === "hard-clear" ? "Hard clear, whole car" : `Clear codes in ${modules[0]?.name ?? "module"}`,
    modules,
    lines,
  };
  if (refused) plan.refused = refused;
  else plan.cannotUndo = CLEAR_CANNOT_UNDO;
  const now = (d.now ?? (() => new Date()))().getTime();
  const recent = (await d.vault.list()).filter((m) => m.kind === "clear-report" && now - Date.parse(m.created) < 86_400_000).length;
  if (recent >= 3) plan.warning = `You cleared ${recent} times in the last day. Clearing again and again restarts the readiness tests each time.`;
  return plan;
}

function judge(before: ModuleFaults, after: ModuleFaults | undefined, cleared: boolean): ModuleResult {
  const res: ModuleResult = { address: before.address, name: "", state: "cleared", codes: [] };
  if (!cleared) {
    res.state = "refused";
    res.codes = before.faults.map((f) => ({ code: f.code, text: f.text, outcome: "refused", note: "The module refused or did not take the clear, so this code is still stored." }));
    return res;
  }
  if (!after || !after.answered) {
    res.state = "did-not-answer";
    res.codes = before.faults.map((f) => ({ code: f.code, text: f.text, outcome: "did-not-answer", note: "The module did not answer when we looked again, so we cannot say." }));
    return res;
  }
  const now = new Map(after.faults.map((f) => [f.code, f]));
  for (const f of before.faults) {
    const n = now.get(f.code);
    if (!n) res.codes.push({ code: f.code, text: f.text, outcome: "cleared", note: "Gone." });
    else if (n.permanent) res.codes.push({ code: f.code, text: f.text, outcome: "not-clearable", note: "Permanent emissions code. The car removes it itself after it passes its own tests." });
    else res.codes.push({ code: f.code, text: f.text, outcome: "came-back", note: "Back straight away, so the cause is still there. Fix the cause, then clear again." });
  }
  const before_ = new Set(before.faults.map((f) => f.code));
  for (const n of after.faults) if (!before_.has(n.code)) res.codes.push({ code: n.code, text: n.text, outcome: "new", note: "A new code that was not there before." });
  const bad = res.codes.filter((c) => c.outcome !== "cleared").length;
  res.state = bad === 0 ? "cleared" : bad === res.codes.length ? "came-back" : "partly";
  return res;
}

const emptyCounts = (): Record<CodeOutcome, number> => ({ cleared: 0, "came-back": 0, "not-clearable": 0, new: 0, "did-not-answer": 0, skipped: 0, refused: 0 });

/** Runs a reviewed plan as a job. Every step is journalled; a failed check sends nothing. */
export async function runClear(d: ClearDeps, runner: JobRunner, plan: ClearPlan, opts: { reason: string; onStep?: RunOptions["onStep"] }): Promise<ClearRun> {
  const targets = plan.modules.filter((m) => m.willClear);
  const addrs = targets.map((t) => t.address);
  let before: ModuleFaults[] = [];
  let after: ModuleFaults[] = [];
  const clearErrors = new Map<number, string>();
  let savedBefore = "";
  let adaptSame = true;
  let adaptUnknown = false;
  let report: ClearReport | undefined;
  let armed: ArmedLink | undefined;
  let clearer: ClearingClient | undefined;
  const adaptHashes = new Map<string, string>();

  const readAdapt = async (a: (typeof ADAPTATIONS)[number]): Promise<string | undefined> => {
    try {
      const b = await createBackup(d.reader, { target: a.address, blocks: [{ did: a.did }] });
      return b.sha256;
    } catch {
      return undefined;
    }
  };
  const sims = d.simModules ?? SIM_MODULES;
  const jobId = crypto.randomUUID();
  const base = {
    reader: d.reader,
    engine: d.engine,
    vin: d.vin,
    addresses: [d.engine, ...d.addresses.filter((a) => a !== d.engine)],
    risk: plan.mode === "hard-clear" ? ("medium" as const) : ("low" as const),
    realCar: d.adapter.grade === "car",
    vault: d.vault,
    env: { ...d.env, ...(d.checklistVault ? { vault: d.checklistVault } : {}) },
    log: d.log,
    name: (a: number) => nameOf(a, d.rows, sims),
  };
  const jc = jobChecks(base, jobId, plan.title);
  const myAdapt = (d.adaptations ?? ADAPTATIONS).filter((a) => (plan.scope.kind === "car" ? d.addresses : addrs).includes(a.address));

  const steps: Step[] = [
    {
      id: "gate",
      label: "Writes allowed for this adapter",
      kind: "check",
      async run() {
        assertWritesEnabled(d.adapter, d.mode);
        return d.adapter.label;
      },
    },
    {
      id: "plan",
      label: "Plan is clear",
      kind: "check",
      async run() {
        if (plan.refused) throw new CheckFailed(plan.refused);
        if (addrs.length === 0) throw new CheckFailed("Nothing to clear.");
        // A plan is only trusted if it still obeys the safety list. Never clear a read-only module.
        for (const t of targets) {
          if (protectionOf(t.address, d.rows, sims).protected) throw new CheckFailed(`${t.name} is read only. Nothing was cleared.`);
        }
        return plural(addrs.length, "module");
      },
    },
    checklistStep({ id: "preflight", label: "Pre-flight checklist", phase: "pre", checks: preList(base, { snapshot: addrs }), ctx: jc.ctx, sink: jc.sink }),
    {
      id: "read-before",
      label: "Read every code and its saved records",
      kind: "read",
      async run() {
        before = await readAll(d.reader, addrs, true);
        const now = await planId(plan.scope, plan.scope.kind === "car" ? await readAll(d.reader, d.addresses, false) : before);
        if (now !== plan.id) throw new CheckFailed("The car changed since you looked. Review it again.");
        return plural(before.reduce((n, m) => n + m.faults.length, 0), "code");
      },
    },
    {
      id: "backup",
      label: "Save a copy to the vault",
      kind: "backup",
      async run() {
        for (const a of myAdapt) {
          const h = await readAdapt(a);
          if (!h) throw new CheckFailed(`Could not read ${a.name}, so no safe copy. Stopping.`);
          adaptHashes.set(`${a.address}:${a.did}`, h);
          const b = await createBackup(d.reader, { target: a.address, blocks: [{ did: a.did }] });
          await d.vault.save("adaptations", a.name, d.vin, b);
        }
        // Verified: read a second time and compared, saved, loaded back from the vault and compared again,
        // then copied outside the vault. Any mismatch stops the job before anything is cleared.
        const again = await readAll(d.reader, addrs, true);
        if (codeKey(again) !== codeKey(before)) throw new CheckFailed("The codes changed between two reads, so the saved list cannot be trusted. Nothing was cleared.");
        const m = await d.vault.save("fault-snapshot", plan.title, d.vin, before);
        const back = (await d.vault.load(m.id)).payload as ModuleFaults[];
        if (JSON.stringify(back) !== JSON.stringify(before)) throw new CheckFailed("The saved list of codes did not match what was read. Nothing was cleared.");
        savedBefore = m.id;
        if (d.mirror) {
          try {
            await d.mirror.save("fault-snapshot", plan.title, d.vin, before);
          } catch (e) {
            throw new CheckFailed(e instanceof Error ? e.message : String(e));
          }
        }
        return d.mirror ? "Read twice, saved, read back, and copied outside the vault" : "Read twice, saved and read back";
      },
    },
    checklistStep({ id: "inflight", label: "In-flight checklist, just before clearing", phase: "in", checks: inList(base), ctx: jc.ctx, sink: jc.sink }),
    {
      id: "arm",
      label: "Arm clearing. This cannot be undone",
      kind: "check",
      async run() {
        // The permission has its own list. A module that is read only, or unknown, makes this throw: it is never armed.
        const spec = clearSpec(addrs, (a) => clearBlockedReason(a, d.rows, sims));
        armed = d.armer.clear(spec);
        clearer = new ClearingClient(armed);
        d.log?.append(jobId, "clear_armed", { modules: addrs, cannot_undo: true });
        return `${CLEAR_CANNOT_UNDO} Armed for ${Math.round(armed.status().remainingMs / 1000)} seconds, ${plural(addrs.length, "module")}, once each.`;
      },
    },
    {
      id: "clear",
      label: "Clear, one module at a time",
      kind: "write",
      async run() {
        if (!clearer || !armed) throw new NothingSent("Clearing was not armed, so nothing was sent.");
        let sent = 0;
        let off: string | undefined;
        const tried = new Set<number>();
        for (const a of addrs) {
          // Before each module, not only before the step: a lost lock or a switched-off Real car mode stops the rest.
          d.guard?.();
          // Cancel stops the modules that are left. What was already cleared stays cleared: a clear cannot be put back.
          if (d.signal?.aborted) {
            if (sent === 0 && clearErrors.size === 0) throw new NothingSent("Stopped before the first module was cleared. Nothing was sent.");
            break;
          }
          if (!armed.armed) {
            off = armed.status().plain ?? "Clearing was switched off.";
            break;
          }
          tried.add(a);
          try {
            await clearer.clearUdsDtcs(a);
            sent++;
          } catch (e) {
            if (e instanceof Disarmed) {
              // Clearing went off (time, Stop, battery, a refused frame). The modules that are left are not touched.
              off = e.plain;
              tried.delete(a);
              break;
            }
            // One try per module. A refusal on one does not stop the others.
            clearErrors.set(a, e instanceof NegativeResponse ? "The module refused the clear." : e instanceof TimeoutError ? "The module did not answer." : "The clear failed.");
          }
        }
        if (off !== undefined) {
          if (sent === 0 && clearErrors.size === 0) throw new NothingSent(`${off} Nothing was sent.`);
          // The modules that were never reached are reported as not cleared, in the words of why.
          for (const a of addrs) if (!clearErrors.has(a) && !tried.has(a)) clearErrors.set(a, `${off} This module was not cleared.`);
        }
        if (sent === 0) throw new Error("No module accepted the clear.");
        return d.signal?.aborted && sent + clearErrors.size < addrs.length ? `${sent} of ${addrs.length} accepted, then stopped by you` : `${sent} of ${addrs.length} accepted`;
      },
    },
    {
      id: "read-after",
      label: "Read everything again",
      kind: "verify",
      async run() {
        after = await readAll(d.reader, addrs, false);
        for (const a of myAdapt) {
          const h = await readAdapt(a);
          // A read that failed is "could not check", never "changed".
          if (h === undefined) adaptUnknown = true;
          else if (h !== adaptHashes.get(`${a.address}:${a.did}`)) adaptSame = false;
        }
        return !adaptSame ? "A learned value changed" : adaptUnknown ? "Could not read learned values again" : "Learned values unchanged";
      },
    },
    checklistStep({ id: "postflight", label: "Post-flight checklist", phase: "post", checks: clearPostList(base, addrs), ctx: jc.ctx, sink: jc.sink }),
    {
      id: "report",
      label: "Write the report",
      kind: "report",
      async run() {
        const modules: ModuleResult[] = before.map((b) => {
          const r = judge(b, after.find((x) => x.address === b.address), !clearErrors.has(b.address));
          r.name = nameOf(b.address, d.rows, sims);
          const err = clearErrors.get(b.address);
          if (err) r.note = err;
          return r;
        });
        for (const m of plan.modules.filter((x) => !x.willClear && x.faults.length > 0)) {
          modules.push({
            address: m.address,
            name: m.name,
            state: "skipped",
            note: m.skip ?? "Left alone",
            codes: m.faults.map((f) => ({ code: f.code, text: f.text, outcome: "skipped" as const, note: m.skip ?? "Left alone" })),
          });
        }
        const counts = emptyCounts();
        for (const m of modules) for (const c of m.codes) counts[c.outcome]++;
        const lines: string[] = [];
        lines.push(`Cleared ${plural(counts.cleared, "code")}.`);
        if (counts["came-back"]) lines.push(`${plural(counts["came-back"], "code")} came back. The cause is still there.`);
        if (counts["not-clearable"]) lines.push(`${plural(counts["not-clearable"], "code")} cannot be cleared (permanent emissions).`);
        if (counts.skipped) lines.push(`${plural(counts.skipped, "code")} left alone in read-only modules.`);
        if (counts["did-not-answer"]) lines.push(`${plural(counts["did-not-answer"], "code")} unknown: the module did not answer.`);
        if (counts.refused) lines.push(`${plural(counts.refused, "code")} not cleared: the module refused or did not take the clear.`);
        if (counts.new) lines.push(`${plural(counts.new, "new code")} appeared.`);
        for (const [a, e] of clearErrors) lines.push(`${nameOf(a, d.rows, sims)}: ${e}`);
        lines.push(!adaptSame ? "A learned value differs from the saved copy. Check the vault." : adaptUnknown ? "Could not read the learned values again, so we cannot say they are unchanged. The saved copy is in the vault." : "Learned values are unchanged.");
        report = {
          mode: plan.mode,
          reason: opts.reason,
          headline: counts["came-back"] + counts["not-clearable"] + counts["did-not-answer"] + counts.new + counts.refused + counts.skipped === 0 ? "All clear" : "Cleared, with notes",
          lines,
          modules,
          counts,
          adaptationsUntouched: adaptSame && !adaptUnknown,
          savedBefore,
        };
        await d.vault.save("clear-report", plan.title, d.vin, report);
        return report.headline;
      },
    },
  ];

  let job: JobReport;
  try {
    job = await runner.run({ id: jobId, title: plan.title, steps }, { ...(d.log ? { log: d.log } : {}), ...(d.guard ? { guard: d.guard } : {}), ...(d.signal ? { signal: d.signal } : {}), ...(opts.onStep ? { onStep: opts.onStep } : {}) });
  } finally {
    // The job is over, whatever happened: the armed link stops existing.
    (armed as ArmedLink | undefined)?.end();
  }
  job.checklist = jc.sink.reports;
  return report ? { job, report } : { job };
}

