/**
 * The site's own account and records code, driven against the fake backend. The pure pieces are the
 * site's real files (cars.ts, register.ts, rules.ts, link.ts, records/*). The glue below is a
 * non-React copy of what useAccount.ts does around them, because the hook needs a browser.
 */
import { COLUMNS, fromRows, toRow, withAccountCars } from "../../site/src/coder/account/cars.ts";
import { registerCar, type CarTable, type Registered } from "../../site/src/coder/account/register.ts";
import { emailProblem, passwordProblem } from "../../site/src/coder/account/rules.ts";
import { readGarage, writeGarage, type Garage, type Vehicle } from "../../site/src/coder/garage/garage.ts";
import { FakeBackend, type Caller, type DbError, type Session } from "./backend.ts";
import type { Clock } from "./clock.ts";
import { CODES } from "./population.ts";

export { COLUMNS, fromRows, toRow, withAccountCars, registerCar, emailProblem, passwordProblem, readGarage, writeGarage };

/** One browser tab's view: a device clock (true time plus skew), saved session, and local garage. */
export class SiteClient {
  readonly backend: FakeBackend;
  readonly clock: Clock;
  skewMs: number;
  session: Session | undefined;
  garage: Garage = { cars: [], current: "" };
  /** Ids that came from the account last time, as the site keeps them. */
  accountIds: string[] = [];
  /** Counts what the user would have seen go wrong. */
  readonly seen = { refreshes: 0, signedOutByMistake: 0, loadFailures: 0, garageEmptiedByOutage: 0 };
  private turn = 0;

  constructor(backend: FakeBackend, clock: Clock, skewMs = 0) {
    this.backend = backend;
    this.clock = clock;
    this.skewMs = skewMs;
  }

  /** True time. The backend sees this. */
  private get caller(): Caller {
    return this.clock;
  }
  /** What this device thinks the time is. */
  deviceNow(): number {
    return this.clock.now() + this.skewMs;
  }

  async signIn(email: string, password: string): Promise<DbError | null> {
    const r = await this.backend.signIn(this.caller, email, password);
    this.clock.advance(this.backend.lastLatencyMs);
    if (r.error || !r.data) return r.error;
    this.session = r.data;
    this.turn++;
    return null;
  }

  signOut(): void {
    this.session = undefined;
    this.turn++;
    this.garage = withAccountCars(this.garage, this.accountIds, [], CODES);
    this.accountIds = [];
  }

  /** Refresh when the device clock says the token is about to end. A wrong clock makes this wrong. */
  async ensureFresh(): Promise<void> {
    const s = this.session;
    if (!s) return;
    if (this.deviceNow() / 1000 < s.expires_at - 60) return;
    const r = await this.backend.refreshSession(this.caller, s.refresh_token);
    this.clock.advance(this.backend.lastLatencyMs);
    this.seen.refreshes++;
    if (r.data) this.session = r.data;
    // A refresh that fails because the service is down keeps the session; only a refusal ends it.
    else if (r.error && (r.error.status === 400)) {
      this.seen.signedOutByMistake++;
      this.session = undefined;
    }
  }

  /** A call that, like the real client library, refreshes once on an expired token and retries. */
  private async authed<T>(call: (token: string | undefined) => Promise<{ data: T | null; error: DbError | null }>): Promise<{ data: T | null; error: DbError | null }> {
    await this.ensureFresh();
    let r = await call(this.session?.access_token);
    this.clock.advance(this.backend.lastLatencyMs);
    if (r.error?.code === "PGRST303" && this.session) {
      const f = await this.backend.refreshSession(this.caller, this.session.refresh_token);
      this.clock.advance(this.backend.lastLatencyMs);
      this.seen.refreshes++;
      if (f.data) {
        this.session = f.data;
        r = await call(this.session.access_token);
        this.clock.advance(this.backend.lastLatencyMs);
      }
    }
    return r;
  }

  readonly table: CarTable = {
    find: async (vin) => {
      const r = await this.authed((t) => this.backend.selectVehicles(this.caller, t, { vin }));
      return { error: r.error, car: fromRows(r.data ?? [], CODES)[0] as Vehicle | undefined };
    },
    insert: async (v) => ({ error: (await this.authed((t) => this.backend.insertVehicle(this.caller, t, toRow(v) as Record<string, unknown>))).error }),
  };

  /** What useAccount.load does: a failed read changes nothing. */
  async load(): Promise<boolean> {
    const asked = this.turn;
    const r = await this.authed((t) => this.backend.selectVehicles(this.caller, t));
    if (r.error) {
      this.seen.loadFailures++;
      return false;
    }
    if (asked !== this.turn) return false;
    const cars = fromRows(r.data ?? [], CODES);
    this.garage = withAccountCars(this.garage, this.accountIds, cars, CODES);
    this.accountIds = cars.map((c) => c.id);
    return true;
  }

  async register(v: Vehicle): Promise<Registered> {
    const done = await registerCar(this.table, v);
    if (!("error" in done)) await this.load();
    return done;
  }

  async unregister(id: string): Promise<boolean> {
    const r = await this.authed((t) => this.backend.deleteVehicle(this.caller, t, id));
    if (r.error) return false;
    this.accountIds = this.accountIds.filter((x) => x !== id);
    return true;
  }
}
