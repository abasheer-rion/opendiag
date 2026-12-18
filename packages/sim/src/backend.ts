/**
 * A local stand-in for the account service the site talks to (Supabase auth plus the vehicles
 * table). It copies the rules in supabase/migrations: row rules, column grants, the 20 car cap, the
 * unique index on (account, VIN), the value checks, and the delete-own-account call. It never opens
 * a socket. Faults are injected on top: latency, 5xx, timeouts, rate limits, expired sessions,
 * clock drift and partial outages.
 */
import { Rng } from "./rng.ts";

export interface DbError {
  message: string;
  code?: string;
  status?: number;
}
export interface Reply<T> {
  data: T | null;
  error: DbError | null;
}

export interface FaultPlan {
  /** Added to every call, milliseconds, uniform between the two. */
  latencyMs: [number, number];
  /** Chance a call answers 5xx. */
  error5xx: number;
  /** Chance a call never answers (the caller sees a timeout after `timeoutMs`). */
  timeout: number;
  /** After a timeout, was the change applied anyway? (The reply was lost, not the request.) */
  timeoutAppliesWrite: boolean;
  timeoutMs: number;
  /** Requests per second per account before 429. 0 turns it off. */
  rateLimitPerSec: number;
  /** Tables that are down. Calls to them answer 503. */
  outageTables: Set<string>;
  /** When set, the auth service is down (sign in and refresh fail). */
  authDown: boolean;
  /** Seconds a session lives. */
  sessionTtlSec: number;
  /** The server clock is this far ahead of true time (it moves expiry only). */
  serverDriftMs: number;
}

export const calm = (): FaultPlan => ({
  latencyMs: [20, 80], error5xx: 0, timeout: 0, timeoutAppliesWrite: true, timeoutMs: 10_000, rateLimitPerSec: 0,
  outageTables: new Set(), authDown: false, sessionTtlSec: 3600, serverDriftMs: 0,
});

export interface VehicleRow {
  id: string;
  user_id: string;
  code: string;
  model: string;
  year: number;
  fuel: string;
  tune: string;
  vin: string | null;
  created_at: string;
}

export interface Session {
  access_token: string;
  refresh_token: string;
  /** Seconds since 1970, by the server's clock. */
  expires_at: number;
  user: { id: string; email: string; created_at: string };
}

interface Account {
  id: string;
  email: string;
  password: string;
  created_at: string;
  confirmed: boolean;
}

/** What a caller can see of time: its own device clock, which may be wrong. */
export interface Caller {
  /** True time, ms. */
  now(): number;
}

export interface BackendStats {
  calls: number;
  injected5xx: number;
  injectedTimeouts: number;
  rateLimited: number;
  expired: number;
  outage: number;
}

const GRANTED_INSERT = new Set(["id", "code", "model", "year", "fuel", "tune", "vin"]);
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
const FUELS = ["petrol", "diesel", "hybrid", "electric"];
const TUNES = ["stock", "stage1", "stage2", "unsure"];

export class FakeBackend {
  plan: FaultPlan;
  readonly stats: BackendStats = { calls: 0, injected5xx: 0, injectedTimeouts: 0, rateLimited: 0, expired: 0, outage: 0 };
  readonly accounts = new Map<string, Account>();
  private readonly byEmail = new Map<string, string>();
  readonly vehicles: VehicleRow[] = [];
  private readonly tokens = new Map<string, { userId: string; exp: number }>();
  private readonly refresh = new Map<string, string>();
  private readonly hits = new Map<string, number[]>();
  private readonly rng: Rng;
  private seq = 0;
  /** Recorded virtual latency of the last call, for the load runner. */
  lastLatencyMs = 0;

  constructor(seed = 1, plan: FaultPlan = calm()) {
    this.rng = new Rng(seed);
    this.plan = plan;
  }

  private serverNow(c: Caller): number {
    return c.now() + this.plan.serverDriftMs;
  }

  /** Common front door: latency, outages, 5xx, timeouts, rate limit. Returns an error or null. */
  private async gate(c: Caller, table: string, who: string | undefined, apply?: () => void): Promise<DbError | null> {
    const p = this.plan;
    this.stats.calls++;
    const lat = this.rng.int(p.latencyMs[0], p.latencyMs[1]);
    this.lastLatencyMs = lat;
    // Yield so other callers can interleave, as separate requests would.
    await Promise.resolve();
    if (p.outageTables.has(table)) {
      this.stats.outage++;
      return { message: "Service unavailable", status: 503 };
    }
    if (p.rateLimitPerSec > 0 && who) {
      const now = c.now();
      const list = (this.hits.get(who) ?? []).filter((t) => now - t < 1000);
      list.push(now);
      this.hits.set(who, list);
      if (list.length > p.rateLimitPerSec) {
        this.stats.rateLimited++;
        return { message: "Too many requests", status: 429 };
      }
    }
    if (this.rng.chance(p.timeout)) {
      this.stats.injectedTimeouts++;
      this.lastLatencyMs = p.timeoutMs;
      if (p.timeoutAppliesWrite) apply?.();
      return { message: "TypeError: fetch failed (timeout)" };
    }
    if (this.rng.chance(p.error5xx)) {
      this.stats.injected5xx++;
      return { message: "Internal server error", status: this.rng.pick([500, 502, 503, 504]) };
    }
    return null;
  }

  // ---- auth

  async signUp(c: Caller, email: string, password: string): Promise<Reply<{ user: { id: string; email: string } }>> {
    const e = await this.gate(c, "auth", `anon:${email}`);
    if (e) return { data: null, error: e };
    if (this.plan.authDown) return { data: null, error: { message: "Service unavailable", status: 503 } };
    if (password.length < 10) return { data: null, error: { message: "Password should be at least 10 characters.", status: 422, code: "weak_password" } };
    const key = email.toLowerCase();
    if (this.byEmail.has(key)) return { data: null, error: { message: "User already registered", status: 422, code: "user_already_exists" } };
    const id = `acct-${++this.seq}`;
    this.accounts.set(id, { id, email: key, password, created_at: new Date(c.now()).toISOString(), confirmed: true });
    this.byEmail.set(key, id);
    return { data: { user: { id, email: key } }, error: null };
  }

  /** Seeds an account directly, as a restore of an existing population would. */
  seedAccount(id: string, email: string, password: string, createdAt: string): void {
    this.accounts.set(id, { id, email: email.toLowerCase(), password, created_at: createdAt, confirmed: true });
    this.byEmail.set(email.toLowerCase(), id);
  }

  private mint(c: Caller, a: Account): Session {
    const exp = Math.floor(this.serverNow(c) / 1000) + this.plan.sessionTtlSec;
    const access = `sim-access-${++this.seq}`;
    const refresh = `sim-refresh-${++this.seq}`;
    this.tokens.set(access, { userId: a.id, exp });
    this.refresh.set(refresh, a.id);
    return { access_token: access, refresh_token: refresh, expires_at: exp, user: { id: a.id, email: a.email, created_at: a.created_at } };
  }

  async signIn(c: Caller, email: string, password: string): Promise<Reply<Session>> {
    const e = await this.gate(c, "auth", `anon:${email}`);
    if (e) return { data: null, error: e };
    if (this.plan.authDown) return { data: null, error: { message: "Service unavailable", status: 503 } };
    const a = this.accounts.get(this.byEmail.get(email.toLowerCase()) ?? "");
    if (!a || a.password !== password) return { data: null, error: { message: "Invalid login credentials", status: 400, code: "invalid_credentials" } };
    return { data: this.mint(c, a), error: null };
  }

  async refreshSession(c: Caller, refreshToken: string): Promise<Reply<Session>> {
    const e = await this.gate(c, "auth", `refresh:${refreshToken}`);
    if (e) return { data: null, error: e };
    if (this.plan.authDown) return { data: null, error: { message: "Service unavailable", status: 503 } };
    const id = this.refresh.get(refreshToken);
    const a = id ? this.accounts.get(id) : undefined;
    if (!a) return { data: null, error: { message: "Invalid Refresh Token: Already Used", status: 400, code: "refresh_token_already_used" } };
    this.refresh.delete(refreshToken);
    return { data: this.mint(c, a), error: null };
  }

  /** Every session ends now, as after a password change or a key rotation. */
  expireAllSessions(): void {
    this.tokens.clear();
    this.refresh.clear();
  }

  private who(c: Caller, token: string | undefined): { id: string } | DbError {
    const t = token ? this.tokens.get(token) : undefined;
    if (!t) return { message: "permission denied for table vehicles", code: "42501", status: 401 };
    if (this.serverNow(c) / 1000 >= t.exp) {
      this.stats.expired++;
      return { message: "JWT expired", code: "PGRST303", status: 401 };
    }
    return { id: t.userId };
  }

  // ---- vehicles, with the rules from the migrations

  async selectVehicles(c: Caller, token: string | undefined, filter: { vin?: string; id?: string } = {}): Promise<Reply<Partial<VehicleRow>[]>> {
    const w = this.who(c, token);
    const e = await this.gate(c, "vehicles", "id" in w ? w.id : undefined);
    if (e) return { data: null, error: e };
    if (!("id" in w)) return { data: null, error: w };
    const rows = this.vehicles
      .filter((v) => v.user_id === w.id && (filter.vin === undefined || v.vin === filter.vin) && (filter.id === undefined || v.id === filter.id))
      .sort((a, b) => a.created_at.localeCompare(b.created_at))
      .map((v) => ({ ...v }));
    return { data: rows, error: null };
  }

  async insertVehicle(c: Caller, token: string | undefined, row: Record<string, unknown>): Promise<Reply<null>> {
    const w = this.who(c, token);
    const e = await this.gate(c, "vehicles", "id" in w ? w.id : undefined, () => {
      if ("id" in w) this.apply(w.id, row);
    });
    if (e) return { data: null, error: e };
    if (!("id" in w)) return { data: null, error: w };
    const bad = this.apply(w.id, row);
    return { data: null, error: bad };
  }

  /** The insert as the database does it. Returns the error, if any. */
  private apply(userId: string, row: Record<string, unknown>): DbError | null {
    for (const k of Object.keys(row)) if (!GRANTED_INSERT.has(k)) return { message: `permission denied for table vehicles`, code: "42501", status: 403 };
    const code = row.code, model = row.model, year = row.year, fuel = row.fuel, tune = row.tune, vin = row.vin ?? null;
    const check = (ok: boolean) => (ok ? null : ({ message: "new row violates check constraint", code: "23514", status: 400 } as DbError));
    const bad =
      check(typeof code === "string" && /^[A-Z0-9]{2,8}$/.test(code)) ??
      check(typeof model === "string" && model.length >= 1 && model.length <= 20) ??
      check(typeof year === "number" && Number.isInteger(year) && year >= 1980 && year <= 2100) ??
      check(typeof fuel === "string" && FUELS.includes(fuel)) ??
      check(typeof tune === "string" && TUNES.includes(tune)) ??
      check(vin === null || (typeof vin === "string" && VIN_RE.test(vin)));
    if (bad) return bad;
    const id = typeof row.id === "string" ? row.id : `veh-${++this.seq}`;
    if (this.vehicles.some((v) => v.id === id)) return { message: "duplicate key value violates unique constraint", code: "23505", status: 409 };
    if (vin !== null && this.vehicles.some((v) => v.user_id === userId && v.vin === vin)) return { message: "duplicate key value violates unique constraint", code: "23505", status: 409 };
    if (this.vehicles.filter((v) => v.user_id === userId).length >= 20) return { message: "car limit reached", code: "P0001", status: 400 };
    this.vehicles.push({ id, user_id: userId, code: code as string, model: model as string, year: year as number, fuel: fuel as string, tune: tune as string, vin: vin as string | null, created_at: new Date(Date.parse("2026-01-01T00:00:00Z") + this.seq * 1000).toISOString() });
    this.seq++;
    return null;
  }

  async deleteVehicle(c: Caller, token: string | undefined, id: string): Promise<Reply<null>> {
    const w = this.who(c, token);
    const e = await this.gate(c, "vehicles", "id" in w ? w.id : undefined, () => {
      if ("id" in w) this.removeOwn(w.id, id);
    });
    if (e) return { data: null, error: e };
    if (!("id" in w)) return { data: null, error: w };
    this.removeOwn(w.id, id);
    return { data: null, error: null };
  }

  private removeOwn(userId: string, id: string): void {
    const i = this.vehicles.findIndex((v) => v.id === id && v.user_id === userId);
    if (i >= 0) this.vehicles.splice(i, 1);
  }

  async deleteOwnAccount(c: Caller, token: string | undefined): Promise<Reply<null>> {
    const w = this.who(c, token);
    const e = await this.gate(c, "auth", "id" in w ? w.id : undefined);
    if (e) return { data: null, error: e };
    if (!("id" in w)) return { data: null, error: { message: "not signed in" } };
    const a = this.accounts.get(w.id);
    if (a) this.byEmail.delete(a.email);
    this.accounts.delete(w.id);
    for (let i = this.vehicles.length - 1; i >= 0; i--) if ((this.vehicles[i] as VehicleRow).user_id === w.id) this.vehicles.splice(i, 1);
    for (const [t, v] of this.tokens) if (v.userId === w.id) this.tokens.delete(t);
    return { data: null, error: null };
  }

  /** Rules the database must hold no matter what the clients did. Returns the problems. */
  invariants(): string[] {
    const out: string[] = [];
    const per = new Map<string, number>();
    const seen = new Set<string>();
    for (const v of this.vehicles) {
      per.set(v.user_id, (per.get(v.user_id) ?? 0) + 1);
      if (!this.accounts.has(v.user_id)) out.push(`car ${v.id} belongs to a missing account`);
      if (v.vin !== null) {
        const k = `${v.user_id}:${v.vin}`;
        if (seen.has(k)) out.push(`account holds VIN ${v.vin} twice`);
        seen.add(k);
        if (!VIN_RE.test(v.vin)) out.push(`bad VIN stored ${v.vin}`);
      }
    }
    for (const [u, n] of per) if (n > 20) out.push(`account ${u} holds ${n} cars`);
    return out;
  }
}
