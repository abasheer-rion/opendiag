// Where a test may point. Local by default. Anything else is refused unless the owner approved a live test (see docs/ops/capacity.md, section "Owner-approved live test").
export const BASE_URL = (__ENV.BASE_URL || "http://127.0.0.1:8788").replace(/\/$/, "");
export const API_URL = (__ENV.API_URL || "http://127.0.0.1:8789").replace(/\/$/, "");
export const OUT_DIR = __ENV.LOADTEST_OUT || "scripts/loadtest/results";

const LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/;
// The one public host a live test may touch, and only the static site. Never the account service, never the release download.
const LIVE_STATIC_HOST = /^https:\/\/opendiag\.endyland\.com(\/|$)/;
// Two separate yeses are needed: LIVE_OK=owner-approved and LIVE_CONFIRM=<the exact host>. One typo or one leftover variable is not enough.
export const LIVE_HOST = "opendiag.endyland.com";

export function assertAllowed(url, role, liveOk) {
  if (LOCAL.test(url)) return;
  if (liveOk && role === "static" && LIVE_STATIC_HOST.test(url) && __ENV.LIVE_OK === "owner-approved" && __ENV.LIVE_CONFIRM === LIVE_HOST) return;
  throw new Error(`refused: ${role} target ${url} is not local. Live tests need the owner's yes, LIVE_OK=owner-approved, LIVE_CONFIRM=opendiag.endyland.com, and only the static site is allowed. See docs/ops/capacity.md.`);
}

// Only live-static.js passes { live: true }: every other script is local-only whatever the environment says.
export function checkTargets(needStatic, needApi, opts) {
  if (needStatic) assertAllowed(BASE_URL, "static", Boolean(opts && opts.live));
  if (needApi) assertAllowed(API_URL, "api", false);
}
