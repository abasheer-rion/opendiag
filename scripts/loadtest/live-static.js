// OWNER-APPROVED LIVE TEST, static site only. Does nothing unless the owner said yes and BOTH LIVE_OK=owner-approved and LIVE_CONFIRM=opendiag.endyland.com are set, and BASE_URL names that host.
// Small on purpose: climbs to LIVE_VUS users (default 25, hard ceiling 60), about 12 minutes in all, stops itself on the first sign of trouble.
// Never touches the account service or the release download (lib/target.js refuses both). See docs/ops/capacity.md, "Owner-approved live test".
//   LIVE_OK=owner-approved LIVE_CONFIRM=opendiag.endyland.com BASE_URL=https://opendiag.endyland.com k6 run scripts/loadtest/live-static.js
import { browseJourney } from "./lib/journeys.js";
import { checkTargets } from "./lib/target.js";
import { makeSummary } from "./lib/report.js";

checkTargets(true, false, { live: true });
if (!/^https:\/\/opendiag\.endyland\.com(\/|$)/.test(__ENV.BASE_URL || "")) throw new Error("a live test needs BASE_URL=https://opendiag.endyland.com");
const asked = Number(__ENV.LIVE_VUS || 25);
if (!(asked >= 1)) throw new Error("LIVE_VUS must be a number of at least 1");
const vus = Math.min(Math.floor(asked), 60);
export const options = {
  userAgent: "opendiag-loadtest/1 (owner-approved capacity test; contact the site owner)",
  scenarios: { live: { executor: "ramping-vus", startVUs: 1, gracefulRampDown: "15s", stages: [
    { duration: "3m", target: Math.ceil(vus / 5) }, { duration: "3m", target: Math.ceil(vus / 2) }, { duration: "3m", target: vus }, { duration: "2m", target: vus }, { duration: "1m", target: 0 },
  ] } },
  // kill switch 1: any of these stops the whole run at once
  thresholds: {
    http_req_failed: [{ threshold: "rate<0.01", abortOnFail: true, delayAbortEval: "20s" }],
    http_req_duration: [{ threshold: "p(95)<1500", abortOnFail: true, delayAbortEval: "20s" }],
    http_reqs: [{ threshold: "rate<400", abortOnFail: true, delayAbortEval: "20s" }], // never above 400 requests a second
  },
  summaryTrendStats: ["avg", "med", "p(95)", "p(99)", "max"],
};
export default function () { browseJourney(); }
export const handleSummary = makeSummary("live-static", { vus });
