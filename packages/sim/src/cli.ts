import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assistedSoak } from "./assist-soak.ts";
import { allScenarios } from "./check-scenarios.ts";
import { PROFILES, runLoad } from "./load.ts";
import { migrationRehearsal } from "./migrate.ts";
import { generatePopulation } from "./population.ts";
import { markdown, passed, type SimRun } from "./report.ts";

const HELP = `usage: pnpm sim [profile] [--no-report] [--out FILE]

profiles
  smoke      about 15 seconds. What CI runs.
  standard   2000 people, three rounds
  rough      heavy faults, relaxed budgets
  soak       4000 people, twelve rounds, watches memory
  all        every profile in turn (the default for "pnpm sim")

Nothing here touches the network, a key, or the hosted project.`;

export async function runProfile(name: string): Promise<SimRun> {
  const t0 = Date.now();
  const profile = PROFILES[name];
  if (!profile) throw new Error(`unknown profile ${name}`);
  const pop = generatePopulation({ seed: profile.seed, users: profile.users });
  // Progress goes to stderr so a slow step is visible while it runs, never silent for minutes.
  const step = (label: string, since: number): void => void process.stderr.write(`  [${((Date.now() - since) / 1000).toFixed(1)} s] ${label}\n`);
  let t = Date.now();
  const load = await runLoad(profile, pop);
  step("load", t);
  const quick = name === "smoke";
  const car = [];
  for (const [k, f] of Object.entries(allScenarios)) {
    t = Date.now();
    if (k.endsWith("Sweep")) car.push(await (f as (n: number) => Promise<import("./car-faults.ts").ScenarioResult>)(quick ? 45 : k.startsWith("clear") ? 220 : 140));
    else if (k === "frameChaos") car.push(await allScenarios.frameChaos(quick ? 45 : 160));
    else car.push(await (f as () => Promise<import("./car-faults.ts").ScenarioResult>)());
    step(k, t);
  }
  // 200 assisted jobs with random trouble is about a minute. The smoke profile runs a short version.
  t = Date.now();
  car.push(await assistedSoak(quick ? 24 : 200));
  step("assistedSoak", t);
  t = Date.now();
  const migration = await migrationRehearsal(quick ? 120 : 400);
  step("migration", t);
  return { profile: name, population: pop.stats, load, car, migration, seconds: (Date.now() - t0) / 1000 };
}

export async function main(argv: string[]): Promise<number> {
  const args = argv.filter((a) => !a.startsWith("--"));
  if (argv.includes("--help") || argv.includes("-h")) return console.log(HELP), 0;
  const outIdx = argv.indexOf("--out");
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
  const outFile = outIdx >= 0 ? (argv[outIdx + 1] as string) : join(root, "docs/sim-report.md");
  const names = args[0] && args[0] !== "all" ? [args[0]] : ["smoke", "standard", "rough", "soak"];
  let ok = true;
  const parts: string[] = [];
  for (const n of names) {
    const r = await runProfile(n);
    const good = passed(r);
    ok &&= good;
    console.log(`${n}: ${good ? "PASS" : "FAIL"}  ${r.load.actions} actions, p95 ${r.load.overall.p95} ms, errors ${(r.load.overall.errorRate * 100).toFixed(2)}%, violations ${r.load.violations.length}, car problems ${r.car.reduce((x, c) => x + c.problems.length, 0)}, migration ${r.migration.status}, ${r.seconds.toFixed(1)} s`);
    for (const b of r.load.budgets.filter((x) => !x.pass)) console.log(`  over budget: ${b.name} ${b.actual} > ${b.limit}`);
    for (const c of r.car) for (const p of c.problems.slice(0, 3)) console.log(`  ${c.name}: ${p}`);
    for (const v of r.load.violations.slice(0, 5)) console.log(`  violation: ${v}`);
    parts.push(markdown(r));
  }
  if (!argv.includes("--no-report")) {
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, parts.join("\n---\n\n"));
    console.log(`report: ${outFile}`);
  }
  return ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exitCode = await main(process.argv.slice(2));
