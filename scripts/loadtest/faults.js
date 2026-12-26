// Error handling test, against the LOCAL MOCK. Sends every kind of failure and checks two things:
//  1. each is put in the right class (retry, wait, refresh the login, or give up), and
//  2. transient ones end in success after retries, permanent ones are tried once and not hammered.
// Also: many users behind one address hit the sign-up limit and must be told to wait, not crash.
// Run: k6 run scripts/loadtest/faults.js
import http from "k6/http";
import exec from "k6/execution";
import { check } from "k6";
import { Counter } from "k6/metrics";

const completed = new Counter("faults_completed");
import { API_URL, checkTargets } from "./lib/target.js";
import { call, classify } from "./lib/resilient.js";
import { anonKey, expectRefusals } from "./lib/journeys.js";
import { makeSummary } from "./lib/report.js";

checkTargets(false, true);
expectRefusals();

// [fault header, expected class on a single try, tries needed in total when the fault clears after 2, retried?]
const CASES = [
  ["500", "transient", true], ["502", "transient", true], ["503", "transient", true], ["504", "transient", true], ["408", "transient", true],
  ["429", "ratelimited", true], ["reset", "network", true], ["html", "transient", true], ["empty", "transient", true],
  ["501", "unsupported", false], ["505", "unsupported", false], ["400", "rejected", false], ["401", "rejected", false], ["403", "rejected", false],
  ["404", "rejected", false], ["405", "rejected", false], ["422", "rejected", false], ["409", "conflict", false],
];

export const options = {
  scenarios: {
    matrix: { executor: "per-vu-iterations", exec: "matrix", vus: 5, iterations: 6, maxDuration: "3m" },
    sharedAddress: { executor: "shared-iterations", exec: "sharedAddress", vus: 10, iterations: 60, maxDuration: "1m", startTime: "5s" },
    randomFaults: { executor: "constant-vus", exec: "randomFaults", vus: 10, duration: "30s", startTime: "10s" },
  },
  thresholds: { checks: ["rate==1"], faults_completed: ["count>=90"], // a dead server runs no checks, and an empty rate passes: so also count finished runs (30 matrix + 60 shared-address)
    "op_call_ok{scenario:randomFaults}": ["rate>0.9"] },
  summaryTrendStats: ["avg", "med", "p(95)", "max"],
};

const key = () => ({ headers: { "Content-Type": "application/json", apikey: anonKey(), Authorization: `Bearer ${anonKey()}`, "x-mock-ip": `10.9.${exec.vu.idInTest}.1` } });
const withFault = (spec, k) => { const p = key(); p.headers["x-mock-fault"] = spec; p.headers["x-mock-fault-key"] = k; p.tags = { name: `fault ${spec}` }; return p; };

export function matrix() {
  for (const [fault, cls, retried] of CASES) {
    const id = `${exec.vu.idInTest}-${exec.vu.iterationInScenario}-${fault}`;
    // one try only: does it get the right name?
    const single = http.get(`${API_URL}/auth/v1/settings`, withFault(fault, `${id}-single`));
    check(single, { [`${fault} is named ${cls}`]: (r) => classify(r, true) === cls });
    // the full path: fault twice then clear (retried kinds), or fault always (permanent kinds)
    const spec = retried ? `${fault}*2` : fault;
    const out = call(() => http.get(`${API_URL}/auth/v1/settings`, withFault(spec, `${id}-full`)), {});
    if (retried) check(out, { [`${fault} retried until it cleared`]: (o) => o.attempts === 3 && o.res.status === 200 });
    else check(out, { [`${fault} not retried`]: (o) => o.attempts === 1 && o.cls === cls });
  }
  // an expired login token: refresh once, then retry, then succeed
  let refreshed = 0;
  const ex = call(() => http.get(`${API_URL}/auth/v1/settings`, withFault("expired*1", `${exec.vu.idInTest}-${exec.vu.iterationInScenario}-exp`)), { refresh: () => { refreshed++; } });
  check(ex, { "expired token: refreshed once, then retried": (o) => refreshed === 1 && o.attempts === 2 });
  const bad = http.get(`${API_URL}/rest/v1/vehicles`, { headers: { apikey: anonKey(), Authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.e30.x" } });
  check(bad, { "forged token is refused (401)": (x) => x.status === 401 });
  const noKey = http.get(`${API_URL}/rest/v1/vehicles`);
  check(noKey, { "missing key is refused (401)": (x) => x.status === 401 });
  const big = http.post(`${API_URL}/auth/v1/signup`, "{not json", key());
  check(big, { "broken body is 400": (x) => x.status === 400 });
  completed.add(1);
}

export function sharedAddress() {
  const email = `shared-${exec.scenario.iterationInTest}-${Date.now()}@example.test`;
  const p = key();
  p.headers["x-mock-ip"] = "203.0.113.7"; // the same address for everyone, like an office or a cafe
  const r = http.post(`${API_URL}/auth/v1/signup`, JSON.stringify({ email, password: "a-long-enough-password" }), p);
  check(r, { "signup is 200 or told to wait (429)": (x) => x.status === 200 || (x.status === 429 && classify(x, true) === "ratelimited" && Number(x.headers["Retry-After"]) > 0) });
  completed.add(1);
}

export function randomFaults() {
  const p = key();
  p.headers["x-mock-fault"] = ["500", "502", "503", "504", "429", "reset"][Math.floor(Math.random() * 6)] + "*1";
  p.headers["x-mock-fault-key"] = `${exec.vu.idInTest}-${exec.vu.iterationInScenario}`;
  call(() => http.get(`${API_URL}/auth/v1/settings`, p), {});
}
export const handleSummary = makeSummary("faults");
