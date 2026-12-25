/**
 * Launch check for OpenDiag Pro.
 *
 *   node scripts/pro-smoke.ts                 launch the packaged app (release-pro/), or Electron on dist-pro if there is none
 *   node scripts/pro-smoke.ts --app <path>    launch this .app
 *   node scripts/pro-smoke.ts --dev           launch Electron on dist-pro even if a packaged app exists
 *
 * The app is started with its hidden --opendiag-smoke flag: a throw-away data folder, a hidden window, the simulator. It must report
 * that the window drew and the simulator answered, with no console errors. While it runs this script lists every network socket
 * of the app and all its helper processes (lsof). The run passes only if the app reports ready, exits 0, and no network socket
 * was ever open. It touches no car, no vault and no saved copy.
 */
import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const arch = process.arch === "x64" ? "x64" : "arm64";
const packaged = join(desktop, "release-pro", `OpenDiag Pro-darwin-${arch}`, "OpenDiag Pro.app");
const appPath = args.includes("--app") ? (args[args.indexOf("--app") + 1] ?? "") : args.includes("--dev") ? "" : existsSync(packaged) ? packaged : "";

const [cmd, cmdArgs] = appPath
  ? [join(appPath, "Contents", "MacOS", "OpenDiag Pro"), ["--opendiag-smoke"]]
  : [join(desktop, "node_modules", "electron", "dist", "Electron.app", "Contents", "MacOS", "Electron"), [join(desktop, "dist-pro", "desktop", "src", "pro", "main.js"), "--opendiag-smoke"]];
if (!existsSync(cmd)) throw new Error(`nothing to launch at ${cmd}. Run pro:package first, or use --dev after Electron is installed.`);
console.log(`launching ${appPath || "Electron on dist-pro (dev)"}`);

/** Every process under `root`, root included. */
function family(root: number): number[] {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }).trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number) as [number, number]);
  const found = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, ppid] of rows) if (found.has(ppid) && !found.has(pid)) (found.add(pid), (grew = true));
  }
  return [...found];
}
/** Internet sockets (TCP, UDP, listening or not) of these processes. */
function sockets(pids: number[]): string[] {
  try {
    const out = execFileSync("lsof", ["-nP", "-a", "-p", pids.join(","), "-i"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return out.split("\n").slice(1).filter(Boolean).map((l) => l.replace(/\s+/g, " "));
  } catch {
    return []; // lsof exits 1 when it finds none
  }
}

const child = spawn(cmd, cmdArgs, { stdio: ["ignore", "pipe", "pipe"] });
let out = "";
let err = "";
child.stdout.on("data", (b: Buffer) => (out += b.toString()));
child.stderr.on("data", (b: Buffer) => (err += b.toString()));
const seen = new Set<string>();
let samples = 0;
const timer = setInterval(() => {
  if (child.pid === undefined) return;
  samples++;
  try {
    for (const s of sockets(family(child.pid))) seen.add(s);
  } catch {
    // the app has gone
  }
}, 250);
const killer = setTimeout(() => child.kill("SIGKILL"), 60_000);

const code: number | null = await new Promise((res) => child.on("exit", (c) => res(c)));
clearInterval(timer);
clearTimeout(killer);

const line = out.split("\n").find((l) => l.startsWith("SMOKE-RESULT "));
const result = line ? (JSON.parse(line.slice("SMOKE-RESULT ".length)) as { ok: boolean; stage?: string; errors?: string[]; failedLoad?: string; reason?: string; version?: string }) : undefined;
const problems: string[] = [];
if (!result) problems.push("the app never reported ready");
else {
  if (!result.ok) problems.push(`the window was not clean: ${result.reason ?? ""} errors=${JSON.stringify(result.errors ?? [])} failedLoad=${result.failedLoad ?? ""}`);
  if (result.stage !== "simulator") problems.push(`the window did not start on the simulator (${result.stage})`);
}
if (code !== 0) problems.push(`the app exited with code ${code}`);
if (samples < 3) problems.push(`only ${samples} socket samples were taken: too short to mean anything`);
if (seen.size > 0) problems.push(`network sockets were open:\n  ${[...seen].join("\n  ")}`);
console.log(`ready: ${result?.ok ? "yes" : "no"}  stage: ${result?.stage ?? "-"}  version: ${result?.version ?? "-"}  console errors: ${result?.errors?.length ?? "-"}  socket samples: ${samples}  network sockets seen: ${seen.size}  exit: ${code}`);
if (problems.length) {
  console.error(`SMOKE FAILED\n- ${problems.join("\n- ")}${err.trim() ? `\nstderr (tail): ${err.trim().slice(-400)}` : ""}`);
  process.exit(1);
}
console.log("SMOKE OK");
