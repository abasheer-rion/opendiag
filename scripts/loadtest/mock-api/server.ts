/**
 * LOCAL MOCK of the account service (Supabase auth and the vehicles table). 127.0.0.1 only, memory only, no keys.
 * It imitates the behaviour client journeys depend on: sign-up, password sign-in, token refresh, sign-out, the vehicles table with
 * row level security (own rows only, user_id never settable, 20 cars per account, field checks, one VIN per account), the shape of
 * every error, per-address rate limits, the project-wide email limit, and injected faults.
 * It is NOT the real service: no real database, no real network, no real password cost. What its numbers do and do not tell us is in docs/ops/capacity.md.
 *
 *   node scripts/loadtest/mock-api/server.ts [--port 8789]
 * Settings by environment: MOCK_RATELIMIT=on|off (default on), MOCK_EMAIL_CONFIRM=on|off (default off),
 * MOCK_LATENCY_MS (default 4, added to every call), MOCK_FAULT_RATE (0..1, random 5xx on any call, default 0).
 * Per call: header x-mock-fault: "503", "503*2" (first two calls with the same x-mock-fault-key), "reset", "slow", "html", "empty".
 * Per user address: header x-mock-ip (so one test machine can act as many addresses). Without it the socket address is used.
 */
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createHmac, pbkdf2, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

const arg = (name: string, def: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? String(process.argv[i + 1]) : def;
};
const PORT = Number(arg("port", "8789"));
const RATELIMIT = (process.env.MOCK_RATELIMIT ?? "on") === "on";
const EMAIL_CONFIRM = (process.env.MOCK_EMAIL_CONFIRM ?? "off") === "on";
const LATENCY = Number(process.env.MOCK_LATENCY_MS ?? "4");
const FAULT_RATE = Number(process.env.MOCK_FAULT_RATE ?? "0");
const ANON_PREFIX = "mock_anon_";
const JWT_SECRET = randomBytes(32); // new every start, never printed
const TTL = 3600;
const KDF_ROUNDS = 2000; // stands in for the real password hashing cost: small but not free

type User = { id: string; email: string; salt: Buffer; hash: Buffer; confirmed: boolean };
type Vehicle = { id: string; user_id: string; code: string; model: string; year: number; fuel: string; tune: string; vin: string | null; created_at: string };
const users = new Map<string, User>(); // by email
const byId = new Map<string, User>();
const refresh = new Map<string, string>(); // refresh token -> user id
const vehicles = new Map<string, Vehicle[]>(); // by user id
const faultCounts = new Map<string, number>();
const stats = { calls: 0, byStatus: {} as Record<string, number>, inflight: 0, peakInflight: 0, emailsSent: 0, signups: 0, signins: 0, rateLimited: 0, faultsInjected: 0, vehiclesTotal: 0 };

const b64 = (b: Buffer | string): string => Buffer.from(b).toString("base64url");
const sign = (uid: string, email: string): string => {
  const head = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const body = b64(JSON.stringify({ sub: uid, email, role: "authenticated", aud: "authenticated", iat: now, exp: now + TTL }));
  return `${head}.${body}.${b64(createHmac("sha256", JWT_SECRET).update(`${head}.${body}`).digest())}`;
};
type Verdict = { uid: string } | { error: "expired" | "invalid" };
const verify = (token: string): Verdict => {
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) return { error: "invalid" };
  const want = createHmac("sha256", JWT_SECRET).update(`${h}.${p}`).digest();
  const got = Buffer.from(s, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return { error: "invalid" };
  const c = JSON.parse(Buffer.from(p, "base64url").toString()) as { sub: string; exp: number };
  return c.exp * 1000 < Date.now() ? { error: "expired" } : { uid: c.sub };
};
const kdf = (pw: string, salt: Buffer): Promise<Buffer> => new Promise((ok, no) => pbkdf2(pw, salt, KDF_ROUNDS, 32, "sha256", (e, k) => (e ? no(e) : ok(k))));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

// Rate limits: counts per address in 5 minute windows (the real service uses a token bucket with bursts; this is the plain version).
const WINDOW = 5 * 60_000;
const buckets = new Map<string, { start: number; n: number }>();
const hit = (key: string, limit: number): boolean => {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || now - b.start > WINDOW) {
    buckets.set(key, { start: now, n: 1 });
    return true;
  }
  b.n++;
  return b.n <= limit;
};
let emailWindow = { start: Date.now(), n: 0 };
const emailAllowed = (): boolean => {
  if (Date.now() - emailWindow.start > 3_600_000) emailWindow = { start: Date.now(), n: 0 };
  emailWindow.n++;
  return emailWindow.n <= 2; // built-in sender: 2 an hour for the whole project
};

const send = (res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}): void => {
  stats.byStatus[status] = (stats.byStatus[status] ?? 0) + 1;
  const text = body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, { "content-type": typeof body === "string" ? "text/html" : "application/json", "content-length": Buffer.byteLength(text), ...extra });
  res.end(text);
};
const authErr = (res: ServerResponse, status: number, error_code: string, msg: string, extra: Record<string, string> = {}): void => send(res, status, { code: status, error_code, msg }, extra);
const pgErr = (res: ServerResponse, status: number, code: string, message: string): void => send(res, status, { code, details: null, hint: null, message });

const readJson = (req: IncomingMessage): Promise<Record<string, unknown> | null> =>
  new Promise((done) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > 65536) req.destroy();
      else parts.push(c);
    });
    req.on("end", () => {
      try {
        const t = Buffer.concat(parts).toString();
        done(t ? (JSON.parse(t) as Record<string, unknown>) : {});
      } catch {
        done(null);
      }
    });
    req.on("error", () => done(null));
  });

const session = (u: User): Record<string, unknown> => {
  const rt = randomBytes(9).toString("base64url");
  refresh.set(rt, u.id);
  const access = sign(u.id, u.email);
  return { access_token: access, token_type: "bearer", expires_in: TTL, expires_at: Math.floor(Date.now() / 1000) + TTL, refresh_token: rt, user: { id: u.id, aud: "authenticated", role: "authenticated", email: u.email } };
};

const CHECKS: Array<[string, (v: Record<string, unknown>) => boolean]> = [
  ["code", (v) => typeof v.code === "string" && /^[A-Z0-9]{2,8}$/.test(v.code)],
  ["model", (v) => typeof v.model === "string" && v.model.length >= 1 && v.model.length <= 20],
  ["year", (v) => typeof v.year === "number" && v.year >= 1980 && v.year <= 2100],
  ["fuel", (v) => ["petrol", "diesel", "hybrid", "electric"].includes(String(v.fuel))],
  ["tune", (v) => ["stock", "stage1", "stage2", "unsure"].includes(String(v.tune))],
  ["vin", (v) => v.vin === undefined || v.vin === null || (typeof v.vin === "string" && /^[A-HJ-NPR-Z0-9]{17}$/.test(v.vin))],
];
const GRANTED = new Set(["id", "code", "model", "year", "fuel", "tune", "vin"]);

async function auth(req: IncomingMessage, res: ServerResponse, url: URL, ip: string): Promise<void> {
  const route = url.pathname.slice("/auth/v1/".length);
  const body = req.method === "POST" || req.method === "PUT" ? await readJson(req) : {};
  if (body === null) return authErr(res, 400, "bad_json", "Could not parse request body as JSON");
  if (route === "signup" && req.method === "POST") {
    if (RATELIMIT && !hit(`otp:${ip}`, 30)) return stats.rateLimited++, authErr(res, 429, "over_request_rate_limit", "Request rate limit reached", { "retry-after": "60" });
    const email = String(body.email ?? "").toLowerCase();
    const pw = String(body.password ?? "");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return authErr(res, 400, "validation_failed", "Unable to validate email address: invalid format");
    if (pw.length < 10) return send(res, 422, { code: 422, error_code: "weak_password", msg: "Password should be at least 10 characters.", weak_password: { reasons: ["length"] } });
    if (users.has(email) && !EMAIL_CONFIRM) return authErr(res, 422, "user_already_exists", "User already registered");
    if (EMAIL_CONFIRM && !emailAllowed()) return stats.rateLimited++, authErr(res, 429, "over_email_send_rate_limit", "email rate limit exceeded");
    if (EMAIL_CONFIRM) stats.emailsSent++;
    if (users.has(email)) return send(res, 200, { id: randomUUID(), aud: "authenticated", role: "", email, identities: [] }); // hides that the address exists
    const salt = randomBytes(8);
    const u: User = { id: randomUUID(), email, salt, hash: await kdf(pw, salt), confirmed: !EMAIL_CONFIRM };
    users.set(email, u);
    byId.set(u.id, u);
    vehicles.set(u.id, []);
    stats.signups++;
    return send(res, 200, EMAIL_CONFIRM ? { id: u.id, aud: "authenticated", role: "", email, identities: [{}] } : session(u));
  }
  if (route === "settings" && req.method === "GET") return send(res, 200, { external: { email: true }, disable_signup: false, mailer_autoconfirm: !EMAIL_CONFIRM });
  if (route === "token" && req.method === "POST") {
    if (RATELIMIT && !hit(`token:${ip}`, 150)) return stats.rateLimited++, authErr(res, 429, "over_request_rate_limit", "Request rate limit reached", { "retry-after": "30" });
    const grant = url.searchParams.get("grant_type");
    if (grant === "password") {
      const u = users.get(String(body.email ?? "").toLowerCase());
      const ok = u ? timingSafeEqual(await kdf(String(body.password ?? ""), u.salt), u.hash) : (await kdf("x", Buffer.alloc(8)), false);
      if (!u || !ok) return authErr(res, 400, "invalid_credentials", "Invalid login credentials");
      if (!u.confirmed) return authErr(res, 400, "email_not_confirmed", "Email not confirmed");
      stats.signins++;
      return send(res, 200, session(u));
    }
    if (grant === "refresh_token") {
      const uid = refresh.get(String(body.refresh_token ?? ""));
      const u = uid ? byId.get(uid) : undefined;
      if (!u) return authErr(res, 400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found");
      refresh.delete(String(body.refresh_token));
      return send(res, 200, session(u));
    }
    return authErr(res, 400, "validation_failed", "unsupported grant_type");
  }
  if (route === "logout" && req.method === "POST") {
    const v = verify((req.headers.authorization ?? "").replace(/^Bearer /i, ""));
    if ("error" in v && v.error === "invalid") return authErr(res, 401, "bad_jwt", "invalid JWT");
    return send(res, 204, undefined);
  }
  if (route === "user" && req.method === "GET") {
    const v = verify((req.headers.authorization ?? "").replace(/^Bearer /i, ""));
    if ("error" in v) return authErr(res, 401, "bad_jwt", v.error === "expired" ? "invalid JWT: token is expired" : "invalid JWT");
    const u = byId.get(v.uid);
    return u ? send(res, 200, { id: u.id, email: u.email, role: "authenticated" }) : authErr(res, 403, "user_not_found", "User from sub claim in JWT does not exist");
  }
  return authErr(res, 404, "not_found", "Path not found");
}

async function rest(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (!String(req.headers.apikey ?? "").startsWith(ANON_PREFIX)) return send(res, 401, { message: "No API key found in request", hint: "No `apikey` request header or url param was found." });
  const v = verify((req.headers.authorization ?? "").replace(/^Bearer /i, ""));
  const route = url.pathname.slice("/rest/v1/".length);
  if ("error" in v) {
    if (v.error === "expired") return send(res, 401, { code: "PGRST303", details: null, hint: null, message: "JWT expired" });
    return send(res, 401, { code: "PGRST301", details: null, hint: null, message: "JWT invalid" });
  }
  const mine = vehicles.get(v.uid);
  if (!mine) return pgErr(res, 403, "42501", "permission denied for table vehicles");
  if (route === "rpc/delete_own_account" && req.method === "POST") {
    const u = byId.get(v.uid);
    if (u) {
      users.delete(u.email);
      byId.delete(u.id);
      stats.vehiclesTotal -= mine.length;
      vehicles.delete(u.id);
    }
    return send(res, 204, undefined);
  }
  if (route !== "vehicles") return send(res, 404, { code: "PGRST125", details: null, hint: null, message: "Invalid path specified in request URL" });
  if (req.method === "GET") {
    const eq = (k: string): string | null => (url.searchParams.get(k) ?? "").startsWith("eq.") ? (url.searchParams.get(k) as string).slice(3) : null;
    const vin = eq("vin");
    const id = eq("id");
    // Row level security: only this account's rows exist as far as the caller can tell. A filter on someone else's id finds nothing.
    let rows = mine.filter((r) => (vin === null || r.vin === vin) && (id === null || r.id === id));
    if (url.searchParams.get("order")?.startsWith("created_at")) rows = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at));
    return send(res, 200, rows.map(({ user_id: _u, ...r }) => r));
  }
  if (req.method === "POST") {
    const body = await readJson(req);
    if (body === null || typeof body !== "object" || Array.isArray(body)) return pgErr(res, 400, "PGRST102", "Empty or invalid json");
    for (const k of Object.keys(body)) if (!GRANTED.has(k)) return pgErr(res, 403, "42501", "permission denied for table vehicles"); // user_id is never grantable
    for (const [name, ok] of CHECKS) if (!ok(body)) return pgErr(res, 400, "23514", `new row for relation "vehicles" violates check constraint "vehicles_${name}_check"`);
    if (mine.length >= 20) return pgErr(res, 400, "P0001", "car limit reached");
    if (body.vin && mine.some((r) => r.vin === body.vin)) return pgErr(res, 409, "23505", 'duplicate key value violates unique constraint "vehicles_user_id_vin_idx"');
    const id = typeof body.id === "string" ? body.id : randomUUID();
    if (Array.from(vehicles.values()).some((rows) => rows.some((r) => r.id === id))) return pgErr(res, 409, "23505", 'duplicate key value violates unique constraint "vehicles_pkey"');
    mine.push({ id, user_id: v.uid, code: String(body.code), model: String(body.model), year: Number(body.year), fuel: String(body.fuel), tune: String(body.tune), vin: (body.vin as string | null | undefined) ?? null, created_at: new Date().toISOString() });
    stats.vehiclesTotal++;
    return send(res, 201, undefined);
  }
  if (req.method === "DELETE") {
    const id = (url.searchParams.get("id") ?? "").replace(/^eq\./, "");
    const i = mine.findIndex((r) => r.id === id);
    if (i >= 0) {
      mine.splice(i, 1);
      stats.vehiclesTotal--;
    }
    return send(res, 204, undefined); // someone else's id deletes nothing and still answers 204, as the real service does
  }
  return send(res, 405, { message: "method not allowed" });
}

/** Returns true when a fault replaced the answer. */
async function fault(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  let spec = String(req.headers["x-mock-fault"] ?? "");
  if (!spec && FAULT_RATE > 0 && Math.random() < FAULT_RATE) spec = ["500", "502", "503", "504"][Math.floor(Math.random() * 4)] as string;
  if (!spec) return false;
  const [kind, times] = spec.split("*");
  if (times) {
    const key = `${String(req.headers["x-mock-fault-key"] ?? "k")}:${spec}`;
    const n = (faultCounts.get(key) ?? 0) + 1;
    faultCounts.set(key, n);
    if (n > Number(times)) return false;
  }
  stats.faultsInjected++;
  if (kind === "reset") {
    stats.byStatus["reset"] = (stats.byStatus["reset"] ?? 0) + 1;
    req.socket.destroy();
    return true;
  }
  if (kind === "slow") await sleep(3000);
  else if (kind === "expired") return send(res, 401, { code: "PGRST303", details: null, hint: null, message: "JWT expired" }), true;
  else if (kind === "html") return send(res, 200, "<html><body>Service is being updated</body></html>"), true;
  else if (kind === "empty") return send(res, 200, undefined), true;
  else if (/^\d{3}$/.test(kind ?? "")) {
    const extra: Record<string, string> = kind === "429" || kind === "503" ? { "retry-after": "1" } : {};
    return send(res, Number(kind), { code: Number(kind), error_code: "injected", msg: `injected fault ${kind}` }, extra), true;
  }
  return false;
}

const server = createServer((req, res) => {
  stats.calls++;
  stats.inflight++;
  stats.peakInflight = Math.max(stats.peakInflight, stats.inflight);
  res.on("close", () => void stats.inflight--);
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const ip = String(req.headers["x-mock-ip"] ?? req.socket.remoteAddress ?? "local");
  void (async () => {
    try {
      if (url.pathname === "/__mock/stats") return send(res, 200, { ...stats, users: users.size, config: { RATELIMIT, EMAIL_CONFIRM, LATENCY, FAULT_RATE } });
      if (url.pathname === "/__mock/reset" && req.method === "POST") {
        for (const m of [users, byId, refresh, vehicles, faultCounts, buckets]) m.clear();
        emailWindow = { start: Date.now(), n: 0 };
        Object.assign(stats, { calls: 0, byStatus: {}, peakInflight: 0, emailsSent: 0, signups: 0, signins: 0, rateLimited: 0, faultsInjected: 0, vehiclesTotal: 0 });
        return send(res, 200, { ok: true });
      }
      if (url.pathname === "/__mock/anon") return send(res, 200, { apikey: `${ANON_PREFIX}local` });
      if (LATENCY > 0) await sleep(LATENCY);
      if (await fault(req, res)) return;
      if (url.pathname.startsWith("/auth/v1/")) return await auth(req, res, url, ip);
      if (url.pathname.startsWith("/rest/v1/")) return await rest(req, res, url);
      send(res, 404, { message: "not found" });
    } catch (e) {
      if (!res.headersSent) send(res, 500, { code: 500, error_code: "unexpected_failure", msg: String(e) });
    }
  })();
});
server.keepAliveTimeout = 30_000;
server.listen(PORT, "127.0.0.1", () => console.log(`mock-api: listening on http://127.0.0.1:${PORT} (ratelimit=${RATELIMIT} email_confirm=${EMAIL_CONFIRM} latency=${LATENCY}ms)`));
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => server.close(() => process.exit(0)));
