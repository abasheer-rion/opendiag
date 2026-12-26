// Sudden crowd: a quiet site gets many times its users in a few seconds (a link goes round), then drops.
// Run: k6 run scripts/loadtest/spike.js     SPIKE=400 for the peak users
import { browseJourney } from "./lib/journeys.js";
import { checkTargets } from "./lib/target.js";
import { LOCAL_THRESHOLDS, num } from "./lib/stages.js";
import { makeSummary } from "./lib/report.js";

checkTargets(true, false);
const spike = num("SPIKE", 400);
export const options = {
  scenarios: { spike: { executor: "ramping-vus", startVUs: 5, gracefulRampDown: "15s", stages: [
    { duration: "20s", target: 10 }, { duration: "5s", target: spike }, { duration: "30s", target: spike }, { duration: "5s", target: 10 }, { duration: "30s", target: 10 }, { duration: "5s", target: 0 },
  ] } },
  thresholds: LOCAL_THRESHOLDS,
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};
export default function () { browseJourney(); }
export const handleSummary = makeSummary("spike", { spike });
