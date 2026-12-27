/**
 * Launch check for OpenDiag Pro.
 *
 *   node scripts/pro-smoke.ts                 launch the packaged app (release-pro/), or Electron on dist-pro if there is none
 *   node scripts/pro-smoke.ts --app <path>    launch this .app (on Windows: this .exe)
 *   node scripts/pro-smoke.ts --dev           launch Electron on dist-pro even if a packaged app exists
 *
 * The app is started with its hidden --opendiag-smoke flag: a throw-away data folder, a hidden window, the simulator. It must report
 * that the window drew and the simulator answered, with no console errors. While it runs this script lists every network socket
 * of the app and all its helper processes (lsof; on Windows tasklist and netstat). The run passes only if the app reports ready, exits 0, and no network socket
 * was ever open. For a packaged app it also reads the Electron switches (run-as-node, NODE_OPTIONS, inspect off; archive check on)
 * and starts it once more with ELECTRON_RUN_AS_NODE=1 to prove that variable is ignored. It touches no car, no vault and no saved copy.
 */
import { spawn, execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { FRAMEWORK_BINARY, fuseProblems } from "./pro-fuses.ts";

const desktop = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const arch = process.arch === "x64" ? "x64" : "arm64";
const windows = process.platform === "win32";
const packaged = join(desktop, "release-pro", `OpenDiag Pro-${windows ? "win32" : "darwin"}-${arch}`, windows ? "OpenDiag Pro.exe" : "OpenDiag Pro.app");
const appPath = args.includes("--app") ? (args[args.indexOf("--app") + 1] ?? "") : args.includes("--dev") ? "" : existsSync(packaged) ? packaged : "";

const electron = join(desktop, "node_modules", "electron", "dist", ...(windows ? ["electron.exe"] : ["Electron.app", "Contents", "MacOS", "Electron"]));
const [cmd, cmdArgs] = appPath
  ? [windows ? appPath : join(appPath, "Contents", "MacOS", "OpenDiag Pro"), ["--opendiag-smoke"]]
  : [electron, [join(desktop, "dist-pro", "desktop", "src", "pro", "main.js"), "--opendiag-smoke"]];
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
/**
 * The same on Windows. The app's helper processes all carry the app's own image name, so they are found by name (close any
 * other copy of the app first). tasklist or netstat failing throws, and then no sample is counted.
 */
function windowsSockets(image: string): string[] {
  const list = execFileSync("tasklist", ["/FI", `IMAGENAME eq ${image}`, "/FO", "CSV", "/NH"], { encoding: "utf8" });
  const pids = new Set([...list.matchAll(/^"[^"]*","(\d+)"/gm)].map((m) => m[1]));
  if (pids.size === 0) throw new Error("the app is not running");
  const net = execFileSync("netstat", ["-ano"], { encoding: "utf8" });
  return net.split("\n").map((l) => l.trim().replace(/\s+/g, " ")).filter((l) => /^(?:TCP|UDP) /.test(l) && pids.has(l.split(" ").at(-1)));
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
  try {
    for (const s of windows ? windowsSockets(basename(cmd)) : sockets(family(child.pid))) seen.add(s);
    samples++; // only a listing that worked counts
  } catch {
    // the app has gone
  }
}, 250);
const killer = setTimeout(() => child.kill("SIGKILL"), 60_000);

// A packaged app must have its Electron switches closed, and must ignore ELECTRON_RUN_AS_NODE (it must still run as the app).
const extra: string[] = [];
if (appPath) {
  try {
    extra.push(...fuseProblems(readFileSync(windows ? appPath : join(appPath, ...FRAMEWORK_BINARY))));
  } catch (e) {
    extra.push(`could not read the Electron switches: ${e instanceof Error ? e.message : String(e)}`);
  }
}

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
problems.push(...extra);
if (appPath && problems.length === 0) {
  const asNode = spawn(cmd, cmdArgs, { stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
  let o = "";
  asNode.stdout.on("data", (b: Buffer) => (o += b.toString()));
  const k = setTimeout(() => asNode.kill("SIGKILL"), 60_000);
  await new Promise((res) => asNode.on("exit", res));
  clearTimeout(k);
  if (!o.includes("SMOKE-RESULT ")) problems.push("with ELECTRON_RUN_AS_NODE=1 the app did not start as the app: the variable is not ignored");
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
