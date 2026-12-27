/**
 * Start check for the built read-only app (Windows in CI, also runs on a Mac).
 *
 *   node scripts/build.ts          first
 *   node scripts/app-smoke.ts      then: start the app in release/, read the simulator's demo car through the window, stop it
 *
 * The app is started as shipped, with a throw-away data folder and Chromium's debug port on 127.0.0.1, which this script uses to
 * look inside the window. It passes only if the page drew, the demo car connected, named its VIN and answered a scan, and the
 * window logged no errors (smoke-verdict.ts). It touches no car and no adapter.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { smokeProblems } from "./smoke-verdict.ts";

const release = join(dirname(fileURLToPath(import.meta.url)), "..", "release", `OpenDiag-${process.platform}-${process.arch}`);
const exe = process.platform === "win32" ? join(release, "OpenDiag.exe") : join(release, "OpenDiag.app", "Contents", "MacOS", "OpenDiag");
if (!existsSync(exe)) throw new Error(`nothing to launch at ${exe}. Run build.ts first.`);

const profile = mkdtempSync(join(tmpdir(), "opendiag-smoke-"));
const child = spawn(exe, ["--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: ["ignore", "ignore", "pipe"] });
let err = "";
child.stderr.on("data", (b: Buffer) => (err += b.toString()));
let gone: string | undefined;
child.on("error", (e) => (gone = e.message));
child.on("exit", (code, signal) => (gone = `exit code ${code ?? signal}`));

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, get: () => Promise<T | undefined> | T | undefined): Promise<T> {
  for (const end = Date.now() + 60_000; Date.now() < end; await sleep(250)) {
    if (gone) throw new Error(`the app stopped (${gone}) while waiting for ${what}`);
    const v = await get();
    if (v !== undefined) return v;
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** The parts of a debug port reply this script reads. */
interface Evaluated { result: { value?: unknown }; exceptionDetails?: { text: string; exception?: { description?: string } } }

/** Runs in the window. */
const PROBE = `(async () => {
  const car = window.opendiag;
  await car.connect({ adapter: "demo" });
  const vehicle = await car.vehicleInfo();
  const scan = await car.scan({ quick: true });
  await car.disconnect();
  return { text: document.body.innerText, vehicle, scan };
})()`;

async function check(): Promise<void> {
  const port = await until("the debug port", () => /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(err)?.[1]);
  const url = await until("the window", async () => {
    const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; url: string; webSocketDebuggerUrl: string }[];
    return list.find((t) => t.type === "page" && t.url.startsWith("opendiag://app/"))?.webSocketDebuggerUrl;
  });

  const ws = new WebSocket(url);
  await new Promise((res, rej) => ((ws.onopen = res), (ws.onerror = () => rej(new Error("could not reach the window")))));
  const errors: string[] = [];
  const waiting = new Map<number, (m: { result: Evaluated; error?: unknown }) => void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.id !== undefined) waiting.get(m.id)?.(m);
    else if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(m.params.args.map((a: { value?: unknown; description?: string }) => a.value ?? a.description).join(" "));
    else if (m.method === "Log.entryAdded" && m.params.entry.level === "error") errors.push(m.params.entry.text);
  };
  let next = 0;
  const send = (method: string, params: object = {}): Promise<Evaluated> =>
    new Promise((res, rej) => {
      const id = ++next;
      const timer = setTimeout(() => rej(new Error(`${method} got no answer`)), 60_000);
      waiting.set(id, (m) => (clearTimeout(timer), m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send("Runtime.enable"); // both also replay what was logged before we connected
  await send("Log.enable");
  await until("the page to draw", async () => ((await send("Runtime.evaluate", { expression: "Boolean(window.opendiag && document.body?.innerText.trim())", returnByValue: true })).result.value ? true : undefined));
  const r = await send("Runtime.evaluate", { expression: PROBE, awaitPromise: true, returnByValue: true });
  ws.close();
  if (r.exceptionDetails) throw new Error(`the window could not read the demo car: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  console.log(`seen: ${JSON.stringify(r.result.value)?.slice(0, 1500)}`);
  const problems = smokeProblems(r.result.value, errors);
  if (problems.length) throw new Error(problems.join("\n"));
}

try {
  await check();
  console.log("SMOKE OK");
} catch (e) {
  console.error(`SMOKE FAILED: ${e instanceof Error ? e.message : String(e)}${err.trim() ? `\nstderr (tail): ${err.trim().slice(-800)}` : ""}`);
  process.exitCode = 1;
} finally {
  child.kill();
  // On Windows the app's helper processes can outlive it for a moment and hold this pipe open, which would keep this script running.
  child.stderr.destroy();
  await sleep(1000);
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  } catch {
    // Windows can hold the folder a moment longer; it is in the temp folder
  }
}
