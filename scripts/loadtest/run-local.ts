/**
 * pnpm loadtest:local  runs the capacity tests against LOCAL copies only: the built site on a small static server and the account mock,
 * both on 127.0.0.1. It refuses to run if a target is set to anything else. Results go to scripts/loadtest/results/ (ignored by git).
 *
 *   pnpm loadtest:local                 quick profile, about 6 minutes
 *   pnpm loadtest:local --full          longer ramps and higher peaks, about 15 minutes
 *   pnpm loadtest:local --only faults   one test (faults, browse, account, mixed, spike, breakpoint-static, breakpoint-api, soak)
 *   pnpm loadtest:local --soak 1800     adds a soak test of that many seconds
 *   pnpm loadtest:local --build         rebuild the site first
 * Needs k6 (already installed at /opt/homebrew/bin/k6 on the dev box). Nothing here touches the internet.
 */
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { get } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2);
const flag = (n: string): boolean => args.includes(`--${n}`);
const val = (n: string): string | undefined => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : undefined);
const STATIC_PORT = Number(process.env.LT_STATIC_PORT ?? 18788);
const API_PORT = Number(process.env.LT_API_PORT ?? 18789);
const out = resolve(process.env.LOADTEST_OUT ?? join(root, "scripts/loadtest/results"));
const full = flag("full");
const only = val("only");
const soakSeconds = val("soak");

const local = (u: string): boolean => /^http:\/\/127\.0\.0\.1:\d+$/.test(u);
const env = { ...process.env, BASE_URL: `http://127.0.0.1:${STATIC_PORT}`, API_URL: `http://127.0.0.1:${API_PORT}`, LOADTEST_OUT: out } as Record<string, string>;
if (!local(env.BASE_URL as string) || !local(env.API_URL as string)) throw new Error("targets must be 127.0.0.1");

const k6 = spawnSync("k6", ["version"], { encoding: "utf8" });
if (k6.status !== 0) {
  console.error("k6 not found on PATH (expected /opt/homebrew/bin/k6)");
  process.exit(2);
}
if (flag("build") || !existsSync(join(root, "packages/site/dist/index.html"))) {
  console.log("building the site ...");
  const b = spawnSync("pnpm", ["--filter", "@opendiag/site", "build"], { cwd: root, stdio: "inherit" });
  if (b.status !== 0) process.exit(b.status ?? 1);
}
mkdirSync(out, { recursive: true });

const children: ChildProcess[] = [];
const start = (file: string, a: string[], e: Record<string, string> = {}): ChildProcess => {
  const c = spawn(process.execPath, [join(root, file), ...a], { cwd: root, env: { ...process.env, ...e }, stdio: ["ignore", "inherit", "inherit"] });
  children.push(c);
  return c;
};
const stopAll = (): void => children.forEach((c) => c.kill("SIGTERM"));
process.on("SIGINT", () => { stopAll(); process.exit(130); });
const ready = (port: number, path: string): Promise<void> =>
  new Promise((ok, no) => {
    const t0 = Date.now();
    const tick = (): void => {
      get({ host: "127.0.0.1", port, path }, (r) => { r.resume(); ok(); }).on("error", () => (Date.now() - t0 > 15000 ? no(new Error(`port ${port} not up`)) : setTimeout(tick, 200)));
    };
    tick();
  });
const rss = (c: ChildProcess): number => {
  const r = spawnSync("ps", ["-o", "rss=", "-p", String(c.pid)], { encoding: "utf8" });
  return Math.round(Number(r.stdout.trim()) / 1024);
};

// A breakpoint run may stop itself, but only after it has really climbed. Dead or broken at the first second is a failure.
const climbedFar = (name: string): boolean => {
  const files = readdirSync(out).filter((f) => f.startsWith(`${name}-`) && f.endsWith(".json")).sort();
  const last = files[files.length - 1];
  if (!last) return false;
  const j = JSON.parse(readFileSync(join(out, last), "utf8")) as { duration_ms: number | null; metrics: Record<string, { count?: number }> };
  return (j.duration_ms ?? 0) >= 15000 && (j.metrics.http_reqs?.count ?? 0) >= 1000;
};

type Run = { name: string; script: string; env: Record<string, string> };
const quick = !full;
const runs: Run[] = [
  { name: "faults", script: "faults.js", env: {} },
  { name: "browse", script: "browse.js", env: { VUS: quick ? "100" : "300", RAMP: quick ? "20" : "60", HOLD: quick ? "40" : "120", THINK_SCALE: "0.3" } },
  { name: "account", script: "account.js", env: { VUS: quick ? "50" : "150", RAMP: quick ? "15" : "40", HOLD: quick ? "30" : "90", THINK_SCALE: "0.3" } },
  { name: "mixed", script: "mixed.js", env: { VUS: quick ? "200" : "600", RAMP: quick ? "20" : "60", HOLD: quick ? "40" : "120", THINK_SCALE: "0.3" } },
  { name: "spike", script: "spike.js", env: { SPIKE: quick ? "400" : "1000", THINK_SCALE: "0.3" } },
  { name: "breakpoint-static", script: "breakpoint.js", env: { BP_TARGET: "static", BP_RAMP: quick ? "60" : "120", BP_MAX_RATE: quick ? "4000" : "8000" } },
  { name: "breakpoint-api", script: "breakpoint.js", env: { BP_TARGET: "api", BP_RAMP: quick ? "60" : "120", BP_MAX_RATE: quick ? "800" : "2000" } },
];
if (soakSeconds) runs.push({ name: "soak", script: "soak.js", env: { SOAK: soakSeconds, THINK_SCALE: "0.3" } });
const selected = only ? runs.filter((r) => r.name === only) : soakSeconds ? runs : runs.filter((r) => r.name !== "soak");
if (selected.length === 0) {
  console.error(`no test named ${only}`);
  process.exit(2);
}

const serverEnv = { MOCK_RATELIMIT: "on", MOCK_LATENCY_MS: "4" };
const web = start("scripts/loadtest/static-server.ts", ["--port", String(STATIC_PORT)]);
const api = start("scripts/loadtest/mock-api/server.ts", ["--port", String(API_PORT)], serverEnv);
await Promise.all([ready(STATIC_PORT, "/__stats"), ready(API_PORT, "/__mock/stats")]);
console.log(`machine: ${process.platform} ${process.arch}, node ${process.version}; servers up (static rss ${rss(web)} MB, mock rss ${rss(api)} MB)`);

let failed = 0;
for (const r of selected) {
  console.log(`\n=== ${r.name} ===`);
  const res = spawnSync("k6", ["run", "--quiet", join(root, "scripts/loadtest", r.script)], { cwd: root, env: { ...env, ...r.env }, stdio: "inherit" });
  const bad = res.status !== 0;
  if (bad && !r.name.startsWith("breakpoint")) failed++; // a breakpoint run is meant to stop at its limit
  if (r.name.startsWith("breakpoint") && !climbedFar(r.name)) {
    failed++; // stopping at once means the server was down or broken, not that it found a limit
    console.log(`${r.name}: FAILED, it stopped before climbing (server down or answering errors from the start)`);
  }
  console.log(`${r.name}: ${bad ? `ended with code ${res.status} (a threshold was crossed, or the test stopped itself at its limit)` : "ok"}; static rss ${rss(web)} MB, mock rss ${rss(api)} MB`);
}
stopAll();
console.log(`\nresults in ${out}`);
process.exit(failed > 0 ? 1 : 0);
