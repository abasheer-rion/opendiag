/**
 * Golden-wire check. Runs every simulator scenario and the assisted-job soak with a recorder on the simulated car, and notes the
 * class of every request frame that reaches it: the service id, and for the services where it matters, the sub-function class.
 * The classes each scenario may emit are stored in docs/safety/golden-wire.json. A scenario that emits a class that is not in its
 * stored set fails, and so does a class with no reviewed reason. New classes need a reviewed update of the file.
 *
 *   node scripts/safety-golden.ts [--update] [--strict]
 *
 * --update rewrites the scenario sets and adds new classes with an UNREVIEWED reason, which the gate then rejects until a person
 * writes the real reason. --strict also fails when a stored class is no longer emitted (the scenario shrank).
 *
 * The recorder wraps the simulated car's request method inside this process only. It changes no source file and sends nothing anywhere.
 * What it proves: which kinds of frame the simulated jobs can put on the wire. What it does not prove: anything about a real car.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SimTransport } from "../packages/core/src/index.ts";
import { assistedSoak } from "../packages/sim/src/assist-soak.ts";
import { allScenarios } from "../packages/sim/src/check-scenarios.ts";
import type { ScenarioResult } from "../packages/sim/src/car-faults.ts";
import { NEVER_ON_WIRE } from "./safety/checks.ts";
import type { GoldenFile } from "./safety/checks.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const file = join(root, "docs/safety/golden-wire.json");

const hex = (n: number): string => n.toString(16).padStart(2, "0");
/** Services whose sub-function changes what the frame means. The suppress-reply bit (0x80) is not part of the class. */
const SUB = new Set([0x10, 0x11, 0x19, 0x27, 0x28, 0x31, 0x3e, 0x83, 0x85, 0x87]);

export function frameClass(data: Uint8Array): string {
  const sid = data[0];
  if (sid === undefined) return "empty";
  if (!SUB.has(sid) || data[1] === undefined) return hex(sid);
  // Security access: an odd sub-function asks for a seed, an even one sends a key.
  if (sid === 0x27) return `27/${data[1] % 2 === 1 ? "seed" : "key"}`;
  return `${hex(sid)}/${hex(data[1] & 0x7f)}`;
}

type Recorder = { current: string; seen: Map<string, Map<string, number>> };

function install(): { rec: Recorder; restore: () => void } {
  const rec: Recorder = { current: "(none)", seen: new Map() };
  const proto = SimTransport.prototype;
  const original = proto.request;
  proto.request = function (this: SimTransport, target: number, data: Uint8Array): Promise<Uint8Array> {
    const m = rec.seen.get(rec.current) ?? new Map<string, number>();
    rec.seen.set(rec.current, m);
    const c = frameClass(data);
    m.set(c, (m.get(c) ?? 0) + 1);
    return original.call(this, target, data);
  };
  return { rec, restore: () => void (proto.request = original) };
}

export interface Recorded {
  seen: Map<string, Map<string, number>>;
  /** Every scenario that ran, including those that put nothing on the simulated car. */
  ran: string[];
}

export async function record(): Promise<Recorded> {
  const { rec, restore } = install();
  const problems: string[] = [];
  const ran: string[] = [];
  try {
    // The same sizes as the smoke profile in packages/sim/src/cli.ts.
    for (const [k, fn] of Object.entries(allScenarios)) {
      rec.current = k;
      ran.push(k);
      let r: ScenarioResult;
      if (k.endsWith("Sweep")) r = await (fn as (n: number) => Promise<ScenarioResult>)(45);
      else if (k === "frameChaos") r = await allScenarios.frameChaos(45);
      else r = await (fn as () => Promise<ScenarioResult>)();
      problems.push(...r.problems.map((p) => `${k}: ${p}`));
      process.stderr.write(`  ${k}: ${[...(rec.seen.get(k) ?? new Map()).values()].reduce((a, b) => a + b, 0)} frames\n`);
    }
    rec.current = "assistedSoak";
    ran.push("assistedSoak");
    const r = await assistedSoak(24);
    problems.push(...r.problems.map((p) => `assistedSoak: ${p}`));
  } finally {
    restore();
  }
  if (problems.length > 0) throw new Error(`a scenario failed while recording, so its frames mean nothing:\n  ${problems.slice(0, 5).join("\n  ")}`);
  return { seen: rec.seen, ran };
}

export function compare(golden: GoldenFile, rec: Recorded, strict: boolean): { errors: string[]; warnings: string[] } {
  const { seen, ran } = rec;
  const errors: string[] = [];
  const warnings: string[] = [];
  const silent = new Set(golden.silent_scenarios ?? []);
  for (const name of ran) if (!seen.has(name) && !silent.has(name) && !(name in golden.scenarios)) errors.push(`scenario ${name} ran and sent no frame, and is not listed as silent: run with --update and review`);
  for (const [name, classes] of seen) {
    const stored = golden.scenarios[name];
    if (silent.has(name)) {
      errors.push(`scenario ${name} is listed as silent but now emits ${[...classes.keys()].sort().join(", ")}`);
      continue;
    }
    if (!stored) {
      errors.push(`scenario ${name} is not in the golden file (it emits ${[...classes.keys()].sort().join(", ") || "nothing"}): run with --update and review`);
      continue;
    }
    for (const c of [...classes.keys()].sort()) {
      if (NEVER_ON_WIRE(c)) errors.push(`scenario ${name} emitted frame class ${c}, which may never reach the wire`);
      else if (!stored.includes(c)) errors.push(`scenario ${name} emitted frame class ${c}, which is not in its golden set (${stored.join(", ")}). A new frame class needs a reviewed update of docs/safety/golden-wire.json with a reason`);
      const why = golden.frame_classes[c]?.reason;
      if (!why || /unreviewed/i.test(why)) errors.push(`frame class ${c} has no reviewed reason in frame_classes`);
    }
    for (const c of stored) if (!classes.has(c)) (strict ? errors : warnings).push(`scenario ${name} no longer emits ${c} (the scenario shrank, or the golden file is stale)`);
  }
  for (const name of Object.keys(golden.scenarios)) if (!ran.includes(name)) errors.push(`golden scenario ${name} did not run: the scenario was removed or renamed`);
  for (const name of silent) if (!ran.includes(name)) errors.push(`silent scenario ${name} did not run: the scenario was removed or renamed`);
  return { errors, warnings };
}

export async function main(argv: string[]): Promise<number> {
  const rec = await record();
  const seen = rec.seen;
  const total = [...seen.values()].reduce((n, m) => n + [...m.values()].reduce((a, b) => a + b, 0), 0);
  const all = new Set([...seen.values()].flatMap((m) => [...m.keys()]));
  console.log(`golden wire: ${seen.size} scenario(s), ${total} request frames, ${all.size} frame class(es): ${[...all].sort().join(" ")}`);
  if (argv.includes("--update")) {
    const old = JSON.parse(readFileSync(file, "utf8").length ? readFileSync(file, "utf8") : "{}") as Partial<GoldenFile>;
    const next: GoldenFile = { version: 1, frame_classes: {}, scenarios: {}, silent_scenarios: rec.ran.filter((n) => !seen.has(n)).sort() };
    for (const [name, m] of [...seen].sort((a, b) => a[0].localeCompare(b[0]))) next.scenarios[name] = [...m.keys()].sort();
    for (const c of [...all].sort()) next.frame_classes[c] = old.frame_classes?.[c] ?? { reason: "UNREVIEWED: say why a simulated job sends this frame" };
    writeFileSync(file, JSON.stringify({ note: "The request frame classes each simulator scenario and the assisted job may put on the simulated car. scripts/safety-golden.ts compares a fresh run with this. A new class needs a person to write its reason; the gate rejects UNREVIEWED.", ...next }, null, 1) + "\n");
    console.log(`wrote ${file}`);
    return 0;
  }
  const golden = JSON.parse(readFileSync(file, "utf8")) as GoldenFile;
  const { errors, warnings } = compare(golden, rec, argv.includes("--strict"));
  for (const w of warnings) console.log(`warning: ${w}`);
  for (const e of errors) console.log(`FAIL: ${e}`);
  console.log(errors.length === 0 ? "golden wire: PASS" : `golden wire: FAIL, ${errors.length} problem(s)`);
  return errors.length === 0 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exitCode = await main(process.argv.slice(2));
