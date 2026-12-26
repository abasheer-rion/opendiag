// Account journey against the LOCAL MOCK: sign up, sign in, save two cars, read back, row-level-security checks, sign out, delete.
// Run: k6 run scripts/loadtest/account.js   (mock must be running: pnpm loadtest:local starts both)
import { expectRefusals, accountJourney, pause } from "./lib/journeys.js";
import { checkTargets } from "./lib/target.js";
import { rampStages } from "./lib/stages.js";
import { makeSummary } from "./lib/report.js";

checkTargets(false, true);
expectRefusals();
export const options = {
  scenarios: { account: { executor: "ramping-vus", startVUs: 1, stages: rampStages(50, 20, 40), gracefulRampDown: "10s" } },
  thresholds: { http_req_failed: [{ threshold: "rate<0.02", abortOnFail: false }], journey_ok: ["rate>0.99"], rls_held: ["rate==1"], op_call_ok: ["rate>0.99"], "http_req_duration{name:auth token?grant_type=password}": ["p(95)<800"] },
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};
export default function () { accountJourney(); pause(1, 3); }
export const handleSummary = makeSummary("account");
