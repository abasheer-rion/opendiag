import { OUT_DIR } from "./target.js";

// Writes the full summary as JSON for the capacity report, and a short text for the terminal.
export function makeSummary(name, extra) {
  return function handleSummary(data) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const slim = { test: name, at: new Date().toISOString(), extra: extra || {}, metrics: {}, duration_ms: data.state ? data.state.testRunDurationMs : null };
    for (const k of Object.keys(data.metrics)) slim.metrics[k] = data.metrics[k].values;
    slim.thresholds = {};
    for (const k of Object.keys(data.metrics)) if (data.metrics[k].thresholds) slim.thresholds[k] = data.metrics[k].thresholds;
    const m = data.metrics;
    const v = (n, f) => (m[n] && m[n].values[f] !== undefined ? m[n].values[f] : null);
    const line = `${name}: ${v("http_reqs", "count")} requests, ${Math.round(v("http_reqs", "rate") || 0)}/s, p95 ${Math.round(v("http_req_duration", "p(95)") || 0)} ms, failed ${(100 * (v("http_req_failed", "rate") || 0)).toFixed(2)}%, max VUs ${v("vus_max", "max")}\n`;
    return { [`${OUT_DIR}/${name}-${stamp}.json`]: JSON.stringify(slim, null, 1), stdout: line };
  };
}
