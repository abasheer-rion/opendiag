import type { ScenarioResult } from "./car-faults.ts";
import type { LoadResult } from "./load.ts";
import type { MigrationResult } from "./migrate.ts";
import type { Population } from "./population.ts";

export interface SimRun {
  profile: string;
  population: Population["stats"];
  load: LoadResult;
  car: ScenarioResult[];
  migration: MigrationResult;
  seconds: number;
}

export const passed = (r: SimRun): boolean => r.load.pass && r.car.every((c) => c.problems.length === 0) && r.migration.status !== "failed";

const row = (...c: (string | number)[]) => `| ${c.join(" | ")} |`;

export function markdown(r: SimRun): string {
  const L = r.load;
  const out: string[] = [];
  out.push("# Production rehearsal report", "");
  out.push(`Profile **${r.profile}**, seed ${L.seed}. Result: **${passed(r) ? "PASS" : "FAIL"}**. Everything here is made up: no real people, cars or services were used. Design: [production-simulation.md](design/production-simulation.md).`, "");
  out.push("## Population", "", Object.entries(r.population).map(([k, v]) => `${k} ${v}`).join(", "), "");
  out.push("## Load", "", `${L.users} people, ${L.rounds} rounds, ${L.actions} actions over ${L.virtualHours} simulated hours. Latency is simulated time, so it measures the effect of the injected faults on the site's own logic, not real network speed.`, "");
  out.push(row("Budget", "Limit", "Actual", "Result"), row("---", "---", "---", "---"));
  for (const b of L.budgets) out.push(row(b.name, b.limit, b.actual, b.pass ? "pass" : "FAIL"));
  out.push("", row("Action", "Count", "Failed", "p50 ms", "p95 ms", "p99 ms"), row("---", "---", "---", "---", "---", "---"));
  for (const o of L.ops) out.push(row(o.name, o.n, o.failed, o.p50, o.p95, o.p99));
  out.push("", `Injected: ${Object.entries(L.backend).map(([k, v]) => `${k} ${v}`).join(", ")}.`, "");
  if (L.violations.length) out.push("Rule violations:", "", ...L.violations.map((v) => `- ${v}`), "");
  out.push("## Car side fault injection", "", row("Scenario", "Runs", "Problems", "Outcomes"), row("---", "---", "---", "---"));
  for (const c of r.car) out.push(row(c.name, c.runs, c.problems.length, c.notes.join("; ").replace(/\|/g, "/") || "-"));
  const gaps = r.car.flatMap((c) => c.gaps.map((g) => `${c.name}: ${g}`));
  if (gaps.length) out.push("", "Known gaps (real, understood, not fixed here):", "", ...gaps.map((g) => `- ${g}`));
  const probs = r.car.flatMap((c) => c.problems.slice(0, 5).map((p) => `${c.name}: ${p}`));
  if (probs.length) out.push("", "Problems found:", "", ...probs.map((p) => `- ${p}`));
  out.push("", "## Migration rehearsal", "");
  const m = r.migration;
  if (m.status === "skipped") out.push(`Skipped: ${m.reason}`);
  else {
    out.push(`PostgreSQL ${m.postgres ?? "?"} on a private socket in a scratch folder. Status: **${m.status}**${m.reason ? ` (${m.reason})` : ""}.`, "", `Applied: ${m.migrations.join(", ")}.`, "", row("Row rule check", "Result"), row("---", "---"));
    for (const c of m.rlsChecks) out.push(row(c.name, c.ok ? "pass" : "FAIL"));
    if (m.differential) out.push("", `Same inserts through the real rules and the fake backend: ${m.differential.same} of ${m.differential.inserts} answered the same (${m.differential.rejected} were refusals).`);
    if (m.differential?.different.length) out.push("", ...m.differential.different.map((d) => `- ${d}`));
  }
  out.push("", `_Run took ${r.seconds.toFixed(1)} s._`, "");
  return out.join("\n");
}
