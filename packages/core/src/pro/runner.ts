import { AsyncLocalStorage } from "node:async_hooks";
import { CircuitBreaker, CircuitOpen, ErrorBudget, ErrorBudgetSpent, RULES, classifyError } from "./reliability.ts";
import type { Classified, FailureClass } from "./reliability.ts";

/**
 * The protocol runner. Every operation on a car (scan, read, clear, coding job, backup, log read) runs
 * inside one of these. It always fires the pre-flight protocol, keeps watch while the operation runs, and
 * always fires the post-flight protocol and every clean-up, even when a step threw or the pre-flight
 * said no. It ends with one record, in plain words, of every error and every retry.
 *
 * Inside a runner, the guarded link tells the runner about every failure and every retry. The runner
 * keeps a circuit breaker and an error budget for the operation, and a job asks it between steps
 * whether it may go on.
 */

export type OperationKind = "scan" | "read" | "clear" | "coding" | "backup" | "log" | "connect" | "settings" | "other";

export type OperationPhase = "run" | "putback";

/** One line of the journal: a failure, a retry, a wait or a stop. */
export interface JournalEvent {
  n: number;
  /** Milliseconds since the operation started. */
  atMs: number;
  target?: number;
  sid?: number;
  attempt: number;
  cls: FailureClass;
  kind: Classified["kind"];
  action: "failed" | "asked-again" | "waited" | "stopped" | "gave-up" | "noted";
  plain: string;
}

export type OperationEnd = "ok" | "refused" | "failed" | "crashed" | "stopped-early";

export interface WhatHappened {
  id: string;
  kind: OperationKind;
  label: string;
  end: OperationEnd;
  ms: number;
  preflight: "ran" | "refused" | "none";
  postflight: "ran" | "failed" | "none";
  cleanups: { name: string; state: "ok" | "failed" }[];
  watchdogs: { name: string; problems: string[] }[];
  errors: number;
  retries: number;
  /** Requests that reached the car with no runner around them. Zero is the only good number. */
  outsideRunner: number;
  breakerOpen: boolean;
  budgetSpent: boolean;
  /** The first lines are kept in full; later ones are counted. */
  events: JournalEvent[];
  droppedEvents: number;
  /** Plain words, one sentence each, for the screen and the history. */
  lines: string[];
}

export interface Watchdog {
  name: string;
  everyMs: number;
  /** Returns a plain problem, or nothing when all is well. A throw counts as a problem. */
  check(scope: OperationScope): string | undefined | Promise<string | undefined>;
  /** A problem stops the operation: no new request is sent except the put-back. */
  fatal?: boolean;
  /** A check that has not answered by then is a problem of its own. Default: three times `everyMs`, at least 5 seconds. */
  maxCheckMs?: number;
}

export const MAX_EVENTS = 200;
/** Longest piece of any one message the record keeps. An error text from outside can be any size. */
export const MAX_TEXT = 400;
const clip = (t: string): string => (t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}...` : t);

let nextId = 1;

/** The live state of one operation. Every guarded link in the operation reports here. */
export class OperationScope {
  readonly id: string;
  readonly kind: OperationKind;
  readonly label: string;
  readonly breaker: CircuitBreaker;
  readonly budget: ErrorBudget;
  readonly events: JournalEvent[] = [];
  readonly problems: string[] = [];
  readonly watchdogProblems = new Map<string, string[]>();
  phase: OperationPhase = "run";
  /** The operation was started by nobody: a request reached a link with no runner. */
  readonly implicit: boolean;
  errors = 0;
  retries = 0;
  outsideRunner = 0;
  droppedEvents = 0;
  private n = 0;
  private aborted: string | undefined;
  private readonly t0: number;
  private readonly clock: () => number;
  /** Where each event is also written (the frame log, the job log). Look only. */
  sink: ((line: string) => void) | undefined;

  constructor(o: { kind: OperationKind; label: string; implicit?: boolean; now?: () => number; breaker?: ConstructorParameters<typeof CircuitBreaker>[0]; budget?: number; sink?: (line: string) => void }) {
    this.id = `op-${nextId++}`;
    this.kind = o.kind;
    this.label = o.label;
    this.implicit = o.implicit === true;
    this.clock = o.now ?? (() => performance.now());
    this.t0 = this.clock();
    this.breaker = new CircuitBreaker(o.breaker);
    this.budget = new ErrorBudget(o.budget);
    this.sink = o.sink;
  }

  elapsedMs(): number {
    return Math.max(0, this.clock() - this.t0);
  }

  private push(e: Omit<JournalEvent, "n" | "atMs">, quiet = false): void {
    const ev: JournalEvent = { n: ++this.n, atMs: Math.round(this.elapsedMs()), ...e, plain: clip(e.plain) };
    if (this.events.length < MAX_EVENTS) this.events.push(ev);
    else this.droppedEvents++;
    if (quiet) return;
    try {
      this.sink?.(`${ev.action}: ${ev.plain}`);
    } catch {
      // The journal is a copy for the owner. A sink that fails never changes what the operation does.
    }
  }

  /** A request failed. Spends the budget, feeds the breaker, and says whether the breaker just opened. */
  failure(c: Classified, ctx: { target?: number; sid?: number; attempt: number }): void {
    this.errors++;
    const key = `${ctx.target ?? "-"}:${ctx.sid ?? "-"}`;
    // A module that answers "no" is talking: that is not trouble with the link, so it does not spend the budget or feed the breaker.
    // Trouble is anything that may clear by itself, anything dangerous, and anything we cannot name.
    const trouble = c.kind === "transient" || c.kind === "dangerous" || c.cls === "unknown";
    if (trouble) this.budget.spend(c.kind);
    const opened = trouble ? this.breaker.note(key, false, c.cls) : false;
    if (!trouble) this.breaker.note(key, true);
    this.push({ ...(ctx.target !== undefined ? { target: ctx.target } : {}), ...(ctx.sid !== undefined ? { sid: ctx.sid } : {}), attempt: ctx.attempt, cls: c.cls, kind: c.kind, action: "failed", plain: c.plain });
    if (opened) this.push({ attempt: ctx.attempt, cls: "circuit-open", kind: "dangerous", action: "stopped", plain: `${RULES["circuit-open"].plain} ${this.breaker.why ?? ""} ${RULES["circuit-open"].action}`.trim() });
    if (this.budget.spent && this.errors > 0 && !opened) this.push({ attempt: ctx.attempt, cls: "error-budget", kind: "dangerous", action: "stopped", plain: `${RULES["error-budget"].plain} ${RULES["error-budget"].action}` });
  }

  /** A request worked. Resets the run of identical failures for that target and service. */
  success(ctx: { target?: number; sid?: number }): void {
    this.breaker.note(`${ctx.target ?? "-"}:${ctx.sid ?? "-"}`, true);
  }

  retry(c: Classified, ctx: { target?: number; sid?: number; attempt: number; waitMs: number; why?: string }): void {
    this.retries++;
    this.push({ ...(ctx.target !== undefined ? { target: ctx.target } : {}), ...(ctx.sid !== undefined ? { sid: ctx.sid } : {}), attempt: ctx.attempt, cls: c.cls, kind: c.kind, action: "asked-again", plain: ctx.why ?? `Asked again after ${ctx.waitMs} ms.` });
  }

  /** A line in the record. `quiet` keeps it out of the frame log: used for things that never touched the car (a refused argument). */
  note(cls: FailureClass, plain: string, action: JournalEvent["action"] = "noted", ctx: { target?: number; sid?: number; attempt?: number; quiet?: boolean } = {}): void {
    this.push({ ...(ctx.target !== undefined ? { target: ctx.target } : {}), ...(ctx.sid !== undefined ? { sid: ctx.sid } : {}), attempt: ctx.attempt ?? 0, cls, kind: RULES[cls].kind, action, plain }, ctx.quiet === true);
  }

  /** May a retry go ahead? The breaker and the budget say no once they have tripped. */
  retryAllowed(): { ok: boolean; why?: string } {
    if (this.breaker.open) return { ok: false, why: "circuit-open" };
    if (this.budget.spent) return { ok: false, why: "error-budget" };
    return { ok: true };
  }

  get tripped(): boolean {
    return this.breaker.open || this.budget.spent;
  }

  /** Stops the operation: no new request goes out except a put-back. */
  abort(reason: string): void {
    if (this.aborted === undefined) {
      this.aborted = clip(reason);
      this.problems.push(this.aborted);
    }
  }
  get abortReason(): string | undefined {
    return this.aborted;
  }

  /** Called by a job between steps. Throws when the operation must stop. A put-back job is never stopped by it. */
  assertMayContinue(): void {
    if (this.phase === "putback") return;
    if (this.breaker.open) throw new CircuitOpen(`${RULES["circuit-open"].plain} ${this.breaker.why ?? ""} ${RULES["circuit-open"].action}`.replace(/\s+/g, " ").trim());
    if (this.budget.spent) throw new ErrorBudgetSpent(`${RULES["error-budget"].plain} ${RULES["error-budget"].action}`);
    if (this.aborted !== undefined) throw new Error(this.aborted);
  }

  /**
   * Called by the guarded link before each request. Once the operation is aborted (time limit, a fatal watch) no
   * new read goes out. A change is never held back here: a put-back or a recovery must always be able to run. What
   * stops new changes is `assertMayContinue`, which a job asks before each step.
   */
  beforeSend(changing: boolean): void {
    if (!changing && this.aborted !== undefined) throw new Error(this.aborted);
  }

  /** A job is about to put the saved copy back. Nothing the breaker or the budget says may block that. */
  beginPutBack(): void {
    this.phase = "putback";
  }
  endPutBack(): void {
    this.phase = "run";
  }

  /** Plain sentences: what went wrong and what was done about it. */
  lines(max = 24): string[] {
    const out: string[] = [];
    for (const e of this.events) {
      if (e.action === "failed") out.push(`${e.plain}`);
      else if (e.action === "asked-again") out.push(`Asked again (attempt ${e.attempt + 1}): ${e.plain}`);
      else out.push(e.plain);
    }
    for (const [name, ps] of this.watchdogProblems) for (const p of ps.slice(0, 2)) out.push(`Watch "${name}": ${p}`);
    const uniq: string[] = [];
    for (const l of out) if (uniq[uniq.length - 1] !== l) uniq.push(l);
    if (uniq.length > max) return [...uniq.slice(0, max - 1), `And ${uniq.length - max + 1 + this.droppedEvents} more.`];
    if (this.droppedEvents > 0) uniq.push(`And ${this.droppedEvents} more.`);
    return uniq;
  }
}

const store = new AsyncLocalStorage<OperationScope>();

/** The operation the calling code is running inside, if any. */
export const currentOperation = (): OperationScope | undefined => store.getStore();

/** Runs `fn` as the given scope's own code. Used by tests and by the runner. */
export const withOperation = <T>(scope: OperationScope, fn: () => T): T => store.run(scope, fn);

export interface Protocol<T> {
  kind: OperationKind;
  label: string;
  /** Throws to refuse. The body is not run; post-flight and clean-ups still are. */
  preflight?: (scope: OperationScope) => void | Promise<void>;
  run: (scope: OperationScope) => Promise<T>;
  /** Always fires: verify, report. A throw is recorded and never hides the body's own error. */
  postflight?: (scope: OperationScope, result: { ok: boolean; error?: Classified }) => void | Promise<void>;
  /** Always fire, in order, each on its own. A throw in one does not stop the next. */
  cleanups?: { name: string; run: (scope: OperationScope) => void | Promise<void> }[];
  watchdogs?: Watchdog[];
  /** Longest the operation may take. Past it the operation is aborted (no new request except a put-back) and the record says so. */
  timeoutMs?: number;
  errorBudget?: number;
  breaker?: ConstructorParameters<typeof CircuitBreaker>[0];
  /** Receives every journal line, then the final record. */
  sink?: (line: string) => void;
  onDone?: (h: WhatHappened) => void;
  now?: () => number;
}

export interface Done<T> {
  ok: boolean;
  value?: T;
  error?: unknown;
  happened: WhatHappened;
}

const msgOf = (e: unknown): string => {
  try {
    return clip(e instanceof Error ? e.message : String(e));
  } catch {
    return "an error that cannot be written down";
  }
};

function finish(scope: OperationScope, p: Protocol<unknown>, f: { end: OperationEnd; pre: WhatHappened["preflight"]; post: WhatHappened["postflight"]; cleanups: WhatHappened["cleanups"] }): WhatHappened {
  const lines = scope.lines();
  const head = f.end === "ok" ? `Finished: ${p.label}.` : f.end === "refused" ? `Not started: ${p.label}.` : f.end === "stopped-early" ? `Stopped early: ${p.label}.` : f.end === "crashed" ? `Something unexpected went wrong in: ${p.label}.` : `Did not finish: ${p.label}.`;
  const all = [head, ...lines];
  if (scope.errors === 0 && scope.retries === 0 && f.end === "ok") all.push("Nothing went wrong.");
  if (f.cleanups.some((c) => c.state === "failed")) all.push(`A clean-up step failed: ${f.cleanups.filter((c) => c.state === "failed").map((c) => c.name).join(", ")}.`);
  if (f.post === "failed") all.push("The final check after the operation did not run properly.");
  if (scope.outsideRunner > 0) all.push(`${scope.outsideRunner} request${scope.outsideRunner === 1 ? "" : "s"} reached the car outside a protected operation.`);
  return {
    id: scope.id,
    kind: scope.kind,
    label: p.label,
    end: f.end,
    ms: Math.round(scope.elapsedMs()),
    preflight: f.pre,
    postflight: f.post,
    cleanups: f.cleanups,
    watchdogs: [...scope.watchdogProblems].map(([name, problems]) => ({ name, problems })),
    errors: scope.errors,
    retries: scope.retries,
    outsideRunner: scope.outsideRunner,
    breakerOpen: scope.breaker.open,
    budgetSpent: scope.budget.spent,
    events: scope.events,
    droppedEvents: scope.droppedEvents,
    lines: all,
  };
}

/**
 * Runs one protocol. Never throws: the result says what happened. When called inside another operation it
 * joins it (same scope, same breaker, same budget) and runs its own pre-flight, post-flight and clean-ups
 * around its own body.
 */
export async function runProtocol<T>(p: Protocol<T>): Promise<Done<T>> {
  const parent = store.getStore();
  const scope = parent && !parent.implicit ? parent : new OperationScope({ kind: p.kind, label: p.label, ...(p.now ? { now: p.now } : {}), ...(p.breaker ? { breaker: p.breaker } : {}), ...(p.errorBudget !== undefined ? { budget: p.errorBudget } : {}), ...(p.sink ? { sink: p.sink } : {}) });
  const joined = scope === parent;
  const timers: ReturnType<typeof setInterval>[] = [];
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let pre: WhatHappened["preflight"] = p.preflight ? "ran" : "none";
  let post: WhatHappened["postflight"] = p.postflight ? "ran" : "none";
  const cleanups: WhatHappened["cleanups"] = [];
  let value: T | undefined;
  let error: unknown;
  let ok = false;
  let refused = false;

  await store.run(scope, async () => {
    if (!joined) {
      for (const w of p.watchdogs ?? []) {
        let busy = false;
        const t = setInterval(() => {
          if (busy) return;
          busy = true;
          void (async () => {
            try {
              // A check that never answers is itself a problem. Its timer is always cleared.
              const limit = w.maxCheckMs ?? Math.max(5_000, 3 * w.everyMs);
              let timer: ReturnType<typeof setTimeout> | undefined;
              const stuck = new Promise<string>((r) => {
                timer = setTimeout(() => r(`the watch did not answer within ${Math.round(limit / 100) / 10} seconds`), Math.max(1, limit));
                timer.unref?.();
              });
              let problem: string | undefined;
              try {
                problem = await Promise.race([Promise.resolve(w.check(scope)), stuck]);
              } finally {
                clearTimeout(timer);
              }
              if (problem) hit(w, clip(String(problem)));
            } catch (e) {
              hit(w, `the watch itself failed: ${msgOf(e)}`);
            } finally {
              busy = false;
            }
          })();
        }, Math.max(1, w.everyMs));
        t.unref?.();
        timers.push(t);
      }
      if (p.timeoutMs !== undefined) {
        deadline = setTimeout(() => {
          scope.note("timeout", `This took longer than the ${Math.round((p.timeoutMs as number) / 1000)} seconds allowed, so no new request is sent.`, "stopped");
          scope.watchdogProblems.set("time limit", [`over ${p.timeoutMs} ms`]);
          scope.abort(`The operation took longer than allowed (${Math.round((p.timeoutMs as number) / 1000)} s).`);
        }, p.timeoutMs);
        deadline.unref?.();
      }
    }
    function hit(w: Watchdog, problem: string): void {
      const list = scope.watchdogProblems.get(w.name) ?? [];
      if (list.length < 5) list.push(problem);
      scope.watchdogProblems.set(w.name, list);
      scope.note("unknown", `${w.name}: ${problem}`, "noted");
      if (w.fatal) scope.abort(`${w.name}: ${problem}`);
    }
    try {
      try {
        await p.preflight?.(scope);
      } catch (e) {
        refused = true;
        pre = "refused";
        error = e;
        scope.note(classifyError(e).cls, msgOf(e), "stopped", { quiet: true });
      }
      if (!refused) {
        try {
          value = await p.run(scope);
          ok = true;
        } catch (e) {
          error = e;
          // A step that threw is a failure the owner must hear about, even if no request failed.
          if (scope.events.length === 0 || scope.events[scope.events.length - 1]?.plain !== msgOf(e)) {
            const c = classifyError(e);
            scope.note(c.cls, msgOf(e).length > 0 ? msgOf(e) : c.plain, "stopped", { quiet: true });
            scope.errors++;
          }
        }
      }
    } finally {
      // Post-flight and clean-ups fire whatever happened above.
      for (const t of timers) clearInterval(t);
      if (deadline) clearTimeout(deadline);
      if (p.postflight) {
        try {
          await p.postflight(scope, { ok, ...(error !== undefined ? { error: classifyError(error) } : {}) });
        } catch (e) {
          post = "failed";
          scope.note(classifyError(e).cls, `The final check after the operation failed: ${msgOf(e)}`, "noted", { quiet: true });
        }
      }
      for (const c of p.cleanups ?? []) {
        try {
          await c.run(scope);
          cleanups.push({ name: c.name, state: "ok" });
        } catch (e) {
          cleanups.push({ name: c.name, state: "failed" });
          scope.note(classifyError(e).cls, `Clean-up "${c.name}" failed: ${msgOf(e)}`, "noted", { quiet: true });
        }
      }
    }
  });

  const end: OperationEnd = refused ? "refused" : ok ? "ok" : scope.abortReason !== undefined ? "stopped-early" : isExpected(error) ? "failed" : "crashed";
  const happened = finish(scope, p, { end, pre, post, cleanups });
  try {
    p.onDone?.(happened);
  } catch {
    // The record is already made. A sink that fails changes nothing.
  }
  return { ok, ...(ok ? { value: value as T } : { error }), happened };
}

/** An error the app itself raises on purpose (a refusal, a failed check, a named stop). Anything else is a surprise. */
function isExpected(e: unknown): boolean {
  if (!(e instanceof Error)) return false;
  return e.name !== "Error" && e.name !== "TypeError" && e.name !== "RangeError" && e.name !== "ReferenceError" && e.name !== "SyntaxError";
}

/** Like `runProtocol`, but gives back the body's value and throws the body's own error, after the post-flight and clean-ups have fired. */
export async function runOperation<T>(p: Protocol<T>): Promise<T> {
  const d = await runProtocol(p);
  if (d.ok) return d.value as T;
  throw d.error;
}
