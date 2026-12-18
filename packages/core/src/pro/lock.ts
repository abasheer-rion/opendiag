/**
 * The per-car session lock. Two Pro windows on one car must never change it at once, or one's
 * rollback can undo the other's finished write. The lock is a small lease file kept in the car's
 * vault folder, so it works across processes and across Pro windows on the same computer. The car
 * is named by its number (VIN), so the same car through a second adapter finds the same file.
 *
 * Rules (each one has a test):
 * - Created whole and exclusive, so two windows cannot both win.
 * - The holder refreshes it while it works. It carries an end time.
 * - It is only taken over when the holder's process is gone AND the end time has passed. A live
 *   holder is never pushed out, even on a slow or jumped clock. A lease written before the computer
 *   last restarted counts as gone: its process number may now belong to another program.
 * - A damaged file is never trusted as free. It is waited out, then moved aside.
 * - Released on every way out: done, failed, rolled back, crash recovery, app quit.
 * Read-only jobs do not take it. They ask `view()` and show the plain state.
 *
 * Storage and clock are passed in, so the tests run on plain maps and a fake clock.
 */

export interface LeaseStorage {
  /** Create only if absent, and show up whole. False when the file is already there. */
  create(name: string, text: string): boolean;
  read(name: string): string | undefined;
  /** Replace the whole file at once. */
  replace(name: string, text: string): void;
  remove(name: string): void;
  /** Milliseconds since the file last changed, by the storage's own clock. Undefined if absent. */
  ageMs(name: string): number | undefined;
}

export class MemoryLeaseStorage implements LeaseStorage {
  readonly files = new Map<string, { text: string; at: number }>();
  private readonly clock: () => number;
  constructor(clock: () => number = Date.now) {
    this.clock = clock;
  }
  create(name: string, text: string): boolean {
    if (this.files.has(name)) return false;
    this.files.set(name, { text, at: this.clock() });
    return true;
  }
  read(name: string): string | undefined {
    return this.files.get(name)?.text;
  }
  replace(name: string, text: string): void {
    this.files.set(name, { text, at: this.clock() });
  }
  remove(name: string): void {
    this.files.delete(name);
  }
  ageMs(name: string): number | undefined {
    const f = this.files.get(name);
    return f ? this.clock() - f.at : undefined;
  }
}

export interface Lease {
  schema: 1;
  car: string;
  /** Random per session. The proof that a lease is ours. */
  session: string;
  pid: number;
  started: number;
  adapter: string;
  /** Last refresh, ms since 1970. */
  beat: number;
  /** After this the lease may be taken over, if its process is gone. */
  expires: number;
  /** Counts refreshes. */
  n: number;
  /** When this computer started, ms since 1970. A lease from an earlier start belongs to a window that is gone, whatever its process number is now. */
  boot?: number;
}

export type LockState = "free" | "mine" | "other" | "waiting";

/** What the window shows. `other` and `waiting` always carry a plain sentence. */
export interface LockView {
  state: LockState;
  message: string;
}

const FREE: LockView = { state: "free", message: "" };

/** Someone else holds the car, or the lock cannot be judged yet. Nothing was changed. */
export class LockBusy extends Error {
  readonly view: LockView;
  constructor(view: LockView) {
    super(view.message);
    this.name = "LockBusy";
    this.view = view;
  }
}

/** This window no longer holds the car. It must stop and not write or restore anything. */
export class LockLost extends Error {
  constructor(message = "This window no longer holds the lock on this car. Another Pro window may have taken over. Nothing more was written or put back. Check the car before going on.") {
    super(message);
    this.name = "LockLost";
  }
}

/** The module's value is not one this window wrote or saw, so another tool changed it. */
export class ChangedByOther extends Error {
  constructor(message = "The module no longer holds a value this window wrote, so something else changed it. Nothing was put back. Check the car before going on.") {
    super(message);
    this.name = "ChangedByOther";
  }
}

export interface CarLockOptions {
  storage: LeaseStorage;
  /** The car's number. Same car through another adapter means the same file. */
  car: string;
  /** Plain name of the adapter, shown to a window that is turned away. */
  adapter: string;
  pid: number;
  /** True while a process with this id exists. Treat "cannot tell" as alive. */
  pidAlive: (pid: number) => boolean;
  /** When this computer started (ms since 1970). Without it a reused process number can hold a car for good after a restart. */
  boot?: number;
  now?: () => number;
  session?: string;
  /** How long a lease lasts after each refresh. */
  ttlMs?: number;
  /** Most the clocks may differ before a lease from the future is not believed. */
  skewMs?: number;
  /** Journal hook for takeovers and releases. */
  log?: (event: string, data: Record<string, unknown>) => void;
}

/** Boot times are worked out from the clock, so they wobble a little. A restart moves them by far more. */
const BOOT_SLACK_MS = 10 * 60_000;
const clock = (ms: number): string => new Date(ms).toTimeString().slice(0, 5);
const safe = (car: string): string => car.replace(/[^\w-]/g, "_");
const say = (n: number): string => (n < 90_000 ? `${Math.max(1, Math.ceil(n / 1000))} seconds` : `${Math.ceil(n / 60_000)} minutes`);

function parse(text: string): Lease | undefined {
  try {
    const l = JSON.parse(text) as Partial<Lease>;
    if (l && l.schema === 1 && typeof l.session === "string" && l.session.length >= 8 && typeof l.car === "string" && Number.isInteger(l.pid) && typeof l.adapter === "string" && Number.isFinite(l.started) && Number.isFinite(l.beat) && Number.isFinite(l.expires)) return l as Lease;
  } catch {
    // fall through
  }
  return undefined;
}

type Judged =
  | { kind: "free" }
  | { kind: "mine"; lease: Lease }
  | { kind: "live"; lease: Lease }
  | { kind: "stale"; lease: Lease }
  | { kind: "wait"; why: string }
  | { kind: "damaged-old" };

export class CarLock {
  readonly session: string;
  readonly file: string;
  private readonly o: Required<Pick<CarLockOptions, "storage" | "car" | "adapter" | "pid" | "pidAlive" | "now" | "ttlMs" | "skewMs">> & Pick<CarLockOptions, "log" | "boot">;
  private depth = 0;
  private started = 0;
  private n = 0;
  private lost = false;
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(opts: CarLockOptions) {
    this.o = { ...opts, now: opts.now ?? Date.now, ttlMs: opts.ttlMs ?? 30_000, skewMs: opts.skewMs ?? 5_000 };
    this.session = opts.session ?? crypto.randomUUID();
    this.file = `lock-${safe(opts.car)}.lease`;
  }

  get held(): boolean {
    return this.depth > 0 && !this.lost;
  }

  private mint(): Lease {
    const now = this.o.now();
    if (this.started === 0) this.started = now;
    return { schema: 1, car: this.o.car, session: this.session, pid: this.o.pid, started: this.started, adapter: this.o.adapter, beat: now, expires: now + this.o.ttlMs, n: this.n++, ...(this.o.boot === undefined ? {} : { boot: this.o.boot }) };
  }

  private judge(text: string | undefined): Judged {
    if (text === undefined) return { kind: "free" };
    const lease = parse(text);
    if (!lease) {
      // Half-written or damaged. It might belong to a live window, so it is waited out, never trusted as free.
      const age = this.o.storage.ageMs(this.file) ?? 0;
      return age >= this.o.ttlMs ? { kind: "damaged-old" } : { kind: "wait", why: "The lock for this car cannot be read right now. Try again in a minute. Nothing was changed." };
    }
    if (lease.session === this.session) return { kind: "mine", lease };
    const now = this.o.now();
    // Alive wins over everything: a slow or paused window keeps its car whatever the clock says.
    // Except a lease from before this computer last started: its process number now belongs to something else.
    const earlierBoot = lease.boot !== undefined && this.o.boot !== undefined && Math.abs(lease.boot - this.o.boot) > BOOT_SLACK_MS;
    if (!earlierBoot && this.o.pidAlive(lease.pid)) return { kind: "live", lease };
    const fromFuture = lease.beat > now + this.o.skewMs || lease.expires > now + this.o.ttlMs + this.o.skewMs;
    if (fromFuture) return { kind: "wait", why: "The lock for this car carries a time ahead of this computer's clock, so it is not safe to take over yet. Try again later. Nothing was changed." };
    if (now <= lease.expires) return { kind: "wait", why: `A Pro window on this computer stopped suddenly while changing this car. Its lock clears in ${say(lease.expires - now)}. Nothing was changed.` };
    return { kind: "stale", lease };
  }

  private busyView(j: Judged): LockView {
    if (j.kind === "wait") return { state: "waiting", message: j.why };
    if (j.kind === "live") {
      const l = j.lease;
      const via = l.adapter === this.o.adapter ? "" : ` through a different adapter (${l.adapter})`;
      return { state: "other", message: `Another Pro window is changing this car${via}, since ${clock(l.started)}. Wait for it to finish. Reading still works. Nothing was changed.` };
    }
    return FREE;
  }

  /** Someone created the file between our look and our create. Say who, or ask for a retry. */
  private raced(): LockView {
    const v = this.busyView(this.judge(this.o.storage.read(this.file)));
    return v.message ? v : { state: "waiting", message: "Another Pro window took this car's lock a moment ago. Try again. Nothing was changed." };
  }

  /** Look only. Safe for read-only jobs and for the status line. */
  view(): LockView {
    const j = this.judge(this.o.storage.read(this.file));
    if (j.kind === "mine") return this.lost ? { state: "waiting", message: new LockLost().message } : { state: "mine", message: "" };
    if (j.kind === "live" || j.kind === "wait") return this.busyView(j);
    return FREE;
  }

  /** Take the lock, or throw LockBusy with plain words. Taking it again from the same session just counts. */
  acquire(): { tookOverFrom?: string } {
    if (this.depth > 0 && !this.lost) {
      this.assertHeld();
      this.depth++;
      return {};
    }
    this.lost = false;
    this.depth = 0;
    const text = this.o.storage.read(this.file);
    const j = this.judge(text);
    let from: string | undefined;
    if (j.kind === "free") {
      if (!this.o.storage.create(this.file, JSON.stringify(this.mint()))) throw new LockBusy(this.raced());
    } else if (j.kind === "mine") {
      // Left by an earlier run of this same session id, which cannot happen with random ids. Treat as ours and refresh.
      this.o.storage.replace(this.file, JSON.stringify(this.mint()));
    } else if (j.kind === "stale" || j.kind === "damaged-old") {
      from = this.takeOver(text as string, j);
    } else {
      throw new LockBusy(this.busyView(j));
    }
    this.depth = 1;
    this.o.log?.("lock_acquired", { car: this.o.car, ...(from ? { tookOverFrom: from } : {}) });
    return from ? { tookOverFrom: from } : {};
  }

  /** Two windows may both see a stale lock. A short guard file lets only one of them replace it. */
  private takeOver(seen: string, j: Judged): string {
    const guard = `${this.file}.takeover`;
    const mine = JSON.stringify({ session: this.session, at: this.o.now() });
    if (!this.o.storage.create(guard, mine)) {
      let g: { at?: number } = {};
      try {
        g = JSON.parse(this.o.storage.read(guard) ?? "{}") as { at?: number };
      } catch {
        // an unreadable guard is old by definition below
      }
      const old = typeof g.at !== "number" || this.o.now() - g.at > 10_000;
      if (old) this.o.storage.remove(guard);
      throw new LockBusy({ state: "waiting", message: "Another Pro window is taking over this car's lock right now. Try again in a moment. Nothing was changed." });
    }
    try {
      // Look again under the guard. If anything moved, we are not the one who may take it.
      if (this.o.storage.read(this.file) !== seen) throw new LockBusy({ state: "waiting", message: "The lock for this car changed while it was being taken over. Try again. Nothing was changed." });
      let from = "an earlier window";
      if (j.kind === "stale") from = `${j.lease.adapter} (process ${j.lease.pid})`;
      else this.o.storage.replace(`${this.file}.damaged-${this.o.now()}`, seen);
      this.o.storage.replace(this.file, JSON.stringify(this.mint()));
      return from;
    } finally {
      this.o.storage.remove(guard);
    }
  }

  /** Still ours? Throws LockLost when the file is gone, damaged, or someone else's. Cheap, so it runs before every step. */
  assertHeld(): void {
    if (this.depth === 0) throw new LockLost("This job does not hold the lock on this car, so it was not allowed to go on.");
    if (this.lost) throw new LockLost();
    const l = parse(this.o.storage.read(this.file) ?? "");
    if (!l || l.session !== this.session) {
      this.lost = true;
      throw new LockLost();
    }
  }

  /** Push the end time out. Called on a timer while held. */
  beat(): void {
    this.assertHeld();
    this.o.storage.replace(this.file, JSON.stringify(this.mint()));
  }

  /** Refresh in the background while a job runs. Never keeps the process alive by itself. */
  startHeartbeat(everyMs = Math.max(1000, Math.floor(this.o.ttlMs / 3))): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      try {
        this.beat();
      } catch {
        // assertHeld already marked it lost. The next step check stops the job.
      }
    }, everyMs);
    (this.timer as { unref?: () => void }).unref?.();
  }

  /** Give the car back. Safe to call on every exit path, and safe to call twice. Never removes someone else's lease. */
  release(): void {
    if (this.depth === 0) return;
    if (--this.depth > 0) return;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    try {
      const l = parse(this.o.storage.read(this.file) ?? "");
      if (l && l.session === this.session) this.o.storage.remove(this.file);
    } finally {
      this.lost = false;
      this.o.log?.("lock_released", { car: this.o.car });
    }
  }

  /** App quit: let go whatever the depth. */
  releaseAll(): void {
    this.depth = Math.min(this.depth, 1);
    this.release();
  }
}
