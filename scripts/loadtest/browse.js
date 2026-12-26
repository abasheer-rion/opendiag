// Site browsing: home, downloads, blog, support, version check, then the web app with all its files.
// Local static server only (see lib/target.js). Run: k6 run scripts/loadtest/browse.js
import { browseJourney } from "./lib/journeys.js";
import { checkTargets } from "./lib/target.js";
import { LOCAL_THRESHOLDS, rampStages } from "./lib/stages.js";
import { makeSummary } from "./lib/report.js";

checkTargets(true, false);
export const options = {
  scenarios: { browse: { executor: "ramping-vus", startVUs: 1, stages: rampStages(100, 30, 60), gracefulRampDown: "10s" } },
  thresholds: LOCAL_THRESHOLDS,
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
};
export default function () { browseJourney(); }
export const handleSummary = makeSummary("browse");
