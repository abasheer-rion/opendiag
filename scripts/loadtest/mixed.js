// A realistic day: most people only read the site, some open the web app, a few make an account, some come back to sign in.
// Split 80 / 12 / 3 / 5 of users. Browse + web app hit the static server, accounts hit the mock. Run: k6 run scripts/loadtest/mixed.js
import { expectRefusals, accountJourney, browseJourney, returningUser, seedUsers, pause } from "./lib/journeys.js";
import { checkTargets } from "./lib/target.js";
import { LOCAL_THRESHOLDS, num } from "./lib/stages.js";
import { makeSummary } from "./lib/report.js";

checkTargets(true, true);
expectRefusals();
const total = num("VUS", 100);
const share = (f) => Math.max(1, Math.round(total * f));
const stages = (peak) => [{ duration: `${num("RAMP", 30)}s`, target: peak }, { duration: `${num("HOLD", 60)}s`, target: peak }, { duration: "10s", target: 0 }];
export const options = {
  scenarios: {
    readers: { executor: "ramping-vus", exec: "reader", stages: stages(share(0.8)), gracefulRampDown: "10s" },
    app_users: { executor: "ramping-vus", exec: "reader", stages: stages(share(0.12)), gracefulRampDown: "10s" },
    signups: { executor: "ramping-vus", exec: "signup", stages: stages(share(0.03)), gracefulRampDown: "10s" },
    returning: { executor: "ramping-vus", exec: "back", stages: stages(share(0.05)), gracefulRampDown: "10s" },
  },
  thresholds: Object.assign({}, LOCAL_THRESHOLDS, { rls_held: ["rate==1"], op_call_ok: ["rate>0.99"] }),
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};
export function setup() { return { creds: seedUsers(20) }; }
export function reader() { browseJourney(); }
export function signup() { accountJourney(); pause(1, 3); }
export function back(d) { returningUser(d.creds[Math.floor(Math.random() * d.creds.length)]); pause(2, 6); }
export const handleSummary = makeSummary("mixed", { total });
