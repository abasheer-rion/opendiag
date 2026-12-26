// Every call goes through here: classify the answer, decide whether to retry, back off with jitter, and count what happened.
import http from "k6/http";
import { sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";
import { API_URL } from "./target.js";

export const retries = new Counter("op_retries");
export const gaveUp = new Counter("op_gave_up");
export const errorsByClass = new Counter("op_errors_by_class");
export const attemptsPerCall = new Trend("op_attempts_per_call");
export const callOk = new Rate("op_call_ok");

const MAX_ATTEMPTS = Number(__ENV.MAX_ATTEMPTS || 4);
const BASE_BACKOFF_MS = Number(__ENV.BACKOFF_MS || 100);
const MAX_BACKOFF_MS = 2000;
const MAX_RETRY_AFTER_S = 3; // a test does not wait a minute; a real client may

/**
 * Names what went wrong. The class decides what to do next:
 *   ok            nothing to do
 *   network       no answer (reset, timeout, refused): retry
 *   ratelimited   429 (and 425): wait as told, retry
 *   transient     408, 500, 502, 503, 504, or a maintenance page where JSON was expected: retry
 *   token         the login token expired: refresh the session, then retry once
 *   conflict      409, the thing is already there: not an error for a retried create
 *   rejected      400, 401, 403, 404, 405, 422 and the rest: our request is wrong or not allowed. Never retried.
 *   unsupported   501 and other 5xx that will not change: never retried
 */
export function classify(res, wantJson) {
  const s = res.status;
  if (s === 0) return "network";
  if (s === 429 || s === 425) return "ratelimited";
  if (s === 408 || s === 500 || s === 502 || s === 503 || s === 504) return "transient";
  if (s === 501 || s >= 505) return "unsupported";
  if (s === 401 && /JWT expired|token is expired|PGRST303|bad_jwt/.test(String(res.body))) return "token";
  if (s === 409) return "conflict";
  if (s >= 400) return "rejected";
  if (wantJson && s !== 204 && s !== 201) {
    const type = String(res.headers["Content-Type"] || "");
    if (!type.includes("json") || String(res.body).length === 0) return "transient";
  }
  return "ok";
}

const sleepMs = (ms) => sleep(ms / 1000);
function backoff(n, res) {
  const ra = res && res.headers ? Number(res.headers["Retry-After"]) : NaN;
  if (ra > 0) return Math.min(ra, MAX_RETRY_AFTER_S) * 1000;
  return Math.random() * Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** n); // full jitter
}

/**
 * call(fn, opts): fn(attempt) returns a k6 response. Retries by class. opts.refresh() is called once when the token class shows up.
 * opts.idempotent=false blocks retry after "network" for requests that may have been applied (the caller must make the create repeatable, for example a client-made id).
 * Returns { res, cls, attempts }.
 */
export function call(fn, opts = {}) {
  const wantJson = opts.wantJson !== false;
  let refreshed = false;
  let res;
  let cls = "network";
  let attempt = 0;
  for (; attempt < MAX_ATTEMPTS; attempt++) {
    res = fn(attempt);
    cls = classify(res, wantJson);
    if (cls === "ok") break;
    errorsByClass.add(1, { class: cls, status: String(res.status) });
    if (cls === "conflict" && opts.conflictIsOk) {
      cls = "ok";
      break;
    }
    if (cls === "token" && opts.refresh && !refreshed) {
      refreshed = true;
      opts.refresh();
      retries.add(1);
      continue;
    }
    if (cls === "network" && opts.idempotent === false) break;
    if (cls !== "network" && cls !== "ratelimited" && cls !== "transient") break;
    if (attempt + 1 >= MAX_ATTEMPTS) break;
    retries.add(1);
    sleepMs(backoff(attempt, res));
  }
  const ok = cls === "ok";
  if (!ok) gaveUp.add(1, { class: cls });
  callOk.add(ok);
  attemptsPerCall.add(attempt + 1);
  return { res, cls, attempts: attempt + 1 };
}

export const jsonHeaders = (extra = {}) => ({ headers: Object.assign({ "Content-Type": "application/json" }, extra) });
export const apiGet = (path, params) => http.get(`${API_URL}${path}`, params);
