// Steady load for a long time to find leaks and slow drift. Default is 5 minutes; SOAK=3600 for an hour.
// Run: k6 run scripts/loadtest/soak.js
import { expectRefusals, accountJourney, browseJourney, pause } from "./lib/journeys.js";
import { checkTargets } from "./lib/target.js";
import { LOCAL_THRESHOLDS, num } from "./lib/stages.js";
import { makeSummary } from "./lib/report.js";

checkTargets(true, true);
expectRefusals();
export const options = {
  scenarios: {
    readers: { executor: "constant-vus", exec: "reader", vus: num("VUS", 40), duration: `${num("SOAK", 300)}s` },
    signups: { executor: "constant-vus", exec: "signup", vus: 2, duration: `${num("SOAK", 300)}s` },
  },
  thresholds: Object.assign({}, LOCAL_THRESHOLDS, { rls_held: ["rate==1"] }),
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};
export function reader() { browseJourney(); }
export function signup() { accountJourney(); pause(2, 5); }
export const handleSummary = makeSummary("soak", { soak_s: num("SOAK", 300) });
