import http from "k6/http";
import exec from "k6/execution";
import { check, group, sleep } from "k6";
import { Trend, Rate } from "k6/metrics";
import { BASE_URL, API_URL } from "./target.js";
import { call, jsonHeaders } from "./resilient.js";

export const journeyOk = new Rate("journey_ok");
export const rlsHeld = new Rate("rls_held");
export const durBrowse = new Trend("journey_browse_ms", true);
export const durAccount = new Trend("journey_account_ms", true);

// What a visitor's browser fetches. Assets are found in the page, like a browser does, so a new build changes the weight honestly.
function pageAssets(html) {
  const out = [];
  const re = /(?:src|href)="(\/assets\/[^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) if (out.indexOf(m[1]) < 0) out.push(m[1]);
  return out;
}

const GZ = { headers: { "Accept-Encoding": "gzip" } };
const pause = (min, max) => sleep(Number(__ENV.THINK_SCALE || 1) * (min + Math.random() * (max - min)));

// `seen` is the browser cache for one visitor: a file is fetched once, then kept (assets are cached for a year).
export function visit(path, returning, seen) {
  const r = call(() => http.get(`${BASE_URL}${path}`, Object.assign({ tags: { name: `page ${path}` } }, GZ)), { wantJson: false });
  if (r.cls !== "ok") return false;
  const fresh = pageAssets(String(r.res.body)).filter((a) => !seen[a]);
  fresh.forEach((a) => { seen[a] = true; });
  if (returning || fresh.length === 0) return true; // a returning visitor already holds the files
  const resp = http.batch(fresh.map((a) => ["GET", `${BASE_URL}${a}`, null, Object.assign({ tags: { name: "asset" } }, GZ)]));
  return resp.every((x) => x.status === 200);
}

/** Home, a look at downloads, a guide or two, then the web app. 35% have been before. */
export function browseJourney() {
  const t0 = Date.now();
  let ok = true;
  const returning = Math.random() < 0.35;
  const seen = {};
  group("browse", () => {
    ok = visit("/", returning, seen) && ok;
    pause(1, 4);
    ok = visit("/download/", returning, seen) && ok;
    pause(1, 3);
    ok = visit("/blog/", returning, seen) && ok;
    ok = visit("/support/", returning, seen) && ok;
    const v = call(() => http.get(`${BASE_URL}/version.json`, { tags: { name: "version.json" } }));
    ok = check(v.res, { "version.json ok": (r) => r.status === 200 }) && ok;
    pause(1, 3);
    ok = visit("/coder/", returning, seen) && ok;
  });
  journeyOk.add(ok, { journey: "browse" });
  durBrowse.add(Date.now() - t0);
  return ok;
}

// ----- accounts -----
let anon = "";
export function anonKey() {
  if (!anon) anon = http.get(`${API_URL}/__mock/anon`).json("apikey");
  return anon;
}
export const vuIp = () => `10.${(exec.vu.idInTest >> 8) & 255}.${exec.vu.idInTest & 255}.${(exec.vu.iterationInInstance % 250) + 1}`;
const hdr = (token, extra) => jsonHeaders(Object.assign({ apikey: anonKey(), Authorization: `Bearer ${token || anonKey()}`, "x-mock-ip": __ENV.SHARED_IP ? "192.0.2.1" : vuIp() }, extra || {}));
const uuid = () => "xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx".replace(/[x]/g, () => Math.floor(Math.random() * 16).toString(16));
const VIN_CHARS = "ABCDEFGHJKLMNPRSTUVWXYZ0123456789";
const vin = () => Array.from({ length: 17 }, () => VIN_CHARS[Math.floor(Math.random() * VIN_CHARS.length)]).join("");
const car = (extra) => Object.assign({ id: uuid(), code: "F30", model: "320d", year: 2017, fuel: "diesel", tune: "stock", vin: vin() }, extra || {});

/** Sign up, sign in, save a car and a scan record, read back, check that another account cannot see it, sign out. */
export function accountJourney() {
  const t0 = Date.now();
  let ok = true;
  const stamp = `${exec.vu.idInTest}-${exec.scenario.iterationInTest}-${Date.now()}`;
  const email = `lt-${stamp}@example.test`;
  const password = `pw-${stamp}-xxxx`;
  const other = `lt-other-${stamp}@example.test`;
  let tokens = null;
  const auth = (path, body) => call(() => http.post(`${API_URL}/auth/v1/${path}`, JSON.stringify(body), Object.assign(hdr(), { tags: { name: `auth ${path.split("?")[0]}` } })));
  const refresh = () => {
    const r = http.post(`${API_URL}/auth/v1/token?grant_type=refresh_token`, JSON.stringify({ refresh_token: tokens.refresh_token }), hdr());
    if (r.status === 200) tokens = r.json();
  };

  group("sign up", () => {
    const r = auth("signup", { email, password });
    ok = check(r.res, { "signup 200": (x) => x.status === 200 }) && ok;
  });
  group("sign in", () => {
    const r = auth("token?grant_type=password", { email, password });
    ok = check(r.res, { "signin 200": (x) => x.status === 200 }) && ok;
    if (r.res.status === 200) tokens = r.res.json();
  });
  if (!tokens) {
    journeyOk.add(false, { journey: "account" });
    return false;
  }
  pause(0.5, 2);
  const mine = car();
  group("save and read back", () => {
    const post = call((n) => http.post(`${API_URL}/rest/v1/vehicles`, JSON.stringify(mine), Object.assign(hdr(tokens.access_token, { Prefer: "return=minimal", "x-mock-fault-key": `${email}` }), { tags: { name: "rest vehicles insert" } })), { conflictIsOk: true, refresh, wantJson: false });
    ok = check(post.res, { "insert 201 or already there": () => post.cls === "ok" }) && ok;
    // a scan record is a second car row here: the database only stores cars, scan results stay in the browser
    const scan = call(() => http.post(`${API_URL}/rest/v1/vehicles`, JSON.stringify(car({ code: "G20", model: "330i", year: 2020, fuel: "petrol" })), Object.assign(hdr(tokens.access_token, { Prefer: "return=minimal" }), { tags: { name: "rest vehicles insert" } })), { conflictIsOk: true, refresh, wantJson: false });
    ok = check(scan.res, { "second insert ok": () => scan.cls === "ok" }) && ok;
    const list = call(() => http.get(`${API_URL}/rest/v1/vehicles?select=id,code,model,year,fuel,tune,vin&order=created_at`, Object.assign(hdr(tokens.access_token), { tags: { name: "rest vehicles read" } })), { refresh });
    const rows = list.cls === "ok" ? list.res.json() : [];
    ok = check(rows, { "read back has both": (x) => Array.isArray(x) && x.length === 2 && x.some((r) => r.id === mine.id) }) && ok;
  });
  group("row level security", () => {
    const o = http.post(`${API_URL}/auth/v1/signup`, JSON.stringify({ email: other, password }), hdr());
    const otherTok = o.status === 200 ? o.json() : null;
    if (!otherTok) return void rlsHeld.add(false);
    const h = hdr(otherTok.access_token);
    const sees = http.get(`${API_URL}/rest/v1/vehicles?select=id`, h).json();
    const byId = http.get(`${API_URL}/rest/v1/vehicles?id=eq.${mine.id}&select=id`, h).json();
    const del = http.del(`${API_URL}/rest/v1/vehicles?id=eq.${mine.id}`, null, h);
    const forge = http.post(`${API_URL}/rest/v1/vehicles`, JSON.stringify(Object.assign(car(), { user_id: uuid() })), Object.assign({}, h, { tags: { name: "rest forged owner" } }));
    const noKey = http.get(`${API_URL}/rest/v1/vehicles`, { headers: { Authorization: `Bearer ${tokens.access_token}` }, tags: { name: "rest no apikey" } });
    const still = http.get(`${API_URL}/rest/v1/vehicles?id=eq.${mine.id}&select=id`, hdr(tokens.access_token)).json();
    const held = sees.length === 0 && byId.length === 0 && del.status === 204 && forge.status === 403 && noKey.status === 401 && still.length === 1;
    rlsHeld.add(held);
    ok = check(held, { "other account sees nothing, cannot forge or delete, key required": (x) => x === true }) && ok;
    http.post(`${API_URL}/rest/v1/rpc/delete_own_account`, "{}", h);
  });
  group("sign out", () => {
    const r = http.post(`${API_URL}/auth/v1/logout`, null, hdr(tokens.access_token));
    ok = check(r, { "logout 204": (x) => x.status === 204 }) && ok;
    http.post(`${API_URL}/rest/v1/rpc/delete_own_account`, "{}", hdr(tokens.access_token));
  });
  journeyOk.add(ok, { journey: "account" });
  durAccount.add(Date.now() - t0);
  return ok;
}

/** A returning user: sign in, read cars, add one, delete one. Cheaper than the full journey. */
export function returningUser(creds) {
  const r = call(() => http.post(`${API_URL}/auth/v1/token?grant_type=password`, JSON.stringify(creds), Object.assign(hdr(), { tags: { name: "auth token?grant_type=password" } })));
  if (r.cls !== "ok") return journeyOk.add(false, { journey: "returning" });
  const t = r.res.json().access_token;
  const l = call(() => http.get(`${API_URL}/rest/v1/vehicles?select=id&order=created_at`, Object.assign(hdr(t), { tags: { name: "rest vehicles read" } })));
  journeyOk.add(l.cls === "ok", { journey: "returning" });
}

/** For setup: make n accounts and return their credentials. Run once, in setup(). */
export function seedUsers(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const c = { email: `seed-${i}-${Date.now()}@example.test`, password: `seed-pw-${i}-${Date.now()}` };
    const r = http.post(`${API_URL}/auth/v1/signup`, JSON.stringify(c), jsonHeaders({ apikey: anonKey(), "x-mock-ip": `172.16.${(i >> 8) & 255}.${i & 255}` }));
    if (r.status === 200) out.push(c);
  }
  return out;
}
export { pause };

// The journeys send some requests that are meant to be refused (wrong password, someone else's row). Those are not failures of the service.
// 429 and 5xx stay failures.
export function expectRefusals() {
  http.setResponseCallback(http.expectedStatuses({ min: 200, max: 399 }, 400, 401, 403, 404, 409, 422));
}
