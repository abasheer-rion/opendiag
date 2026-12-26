// Finds where the LOCAL servers give way: arrivals per second climb until slow or failing answers stop the test.
// BP_TARGET=static (default) or api. Stops by itself when p95 > BP_P95 ms (default 1000) or errors > 5%, and says where.
// This finds the limit of the test machine and the small local servers. It is not the limit of the real hosts.
import http from "k6/http";
import { check } from "k6";
import { API_URL, BASE_URL, checkTargets } from "./lib/target.js";
import { anonKey, expectRefusals, vuIp } from "./lib/journeys.js";
import { num } from "./lib/stages.js";
import { makeSummary } from "./lib/report.js";

const target = __ENV.BP_TARGET || "static";
checkTargets(target === "static", target === "api");
expectRefusals();
const max = num("BP_MAX_RATE", 6000);
export const options = {
  scenarios: { climb: { executor: "ramping-arrival-rate", startRate: 50, timeUnit: "1s", preAllocatedVUs: 200, maxVUs: num("BP_MAX_VUS", 4000), stages: [{ duration: `${num("BP_RAMP", 120)}s`, target: max }] } },
  thresholds: {
    http_req_failed: [{ threshold: "rate<0.05", abortOnFail: true, delayAbortEval: "5s" }],
    http_req_duration: [{ threshold: `p(95)<${num("BP_P95", 1000)}`, abortOnFail: true, delayAbortEval: "5s" }],
  },
  summaryTrendStats: ["avg", "med", "p(95)", "p(99)", "max"],
};
export function setup() { return target === "api" ? { key: anonKey() } : {}; }
export default function (d) {
  if (target === "static") {
    const r = http.get(`${BASE_URL}/assets/${__ENV.BP_ASSET || "vendor-IncWumav.js"}`, { headers: { "Accept-Encoding": "gzip" }, tags: { name: "breakpoint asset" } });
    check(r, { ok: (x) => x.status === 200 || x.status === 404 });
  } else {
    // one sign-in on a user that does not exist: costs the password hash like a real sign-in, writes nothing
    http.post(`${API_URL}/auth/v1/token?grant_type=password`, JSON.stringify({ email: "nobody@example.test", password: "wrong-password-1" }), { headers: { "Content-Type": "application/json", apikey: d.key, "x-mock-ip": vuIp() }, tags: { name: "breakpoint signin" } });
  }
}
export const handleSummary = makeSummary(`breakpoint-${target}`, { target });
