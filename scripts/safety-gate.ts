/**
 * The safety gate. Fails closed: any finding, or any check that cannot run, is a non-zero exit.
 *
 *   node scripts/safety-gate.ts [--base <ref>] [--json] [--print-hash] [--list]
 *
 * Environment (read here and nowhere else; none of it can loosen a rule):
 *   SAFETY_BASE    ref to diff against (default origin/main)
 *   SAFETY_REVIEW  review record name to look for first
 *   SAFETY_TODAY   YYYY-MM-DD, for tests of waivers
 *
 * What it checks is in scripts/safety/checks.ts and docs/safety/PROTOCOLS.md. Static scans are text scans: they catch the
 * ordinary ways of getting this wrong and every new file that does the dangerous thing, not an attacker who writes around them.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOWED_CHANNELS } from "../packages/desktop/src/contract.ts";
import { PRO_ALLOWED } from "../packages/desktop/src/pro/contract.ts";
import { criticalHash, loadRegisters, runChecks } from "./safety/checks.ts";
import { classifyChange, realCtx } from "./safety/lib.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function main(argv: string[]): number {
  const baseAt = argv.indexOf("--base");
  const base = baseAt >= 0 ? argv[baseAt + 1] : undefined;
  const ctx = realCtx(root, process.env, base ? { base } : {});
  const reg = loadRegisters(ctx, []);
  if (argv.includes("--print-hash")) {
    if (!reg) return console.error("registers do not load"), 1;
    console.log(criticalHash(ctx, reg.crit));
    return 0;
  }
  if (argv.includes("--list") && reg) {
    const c = classifyChange(reg.crit, ctx.changed);
    console.log(`change class ${c.cls}, ${c.files.length} file(s) against ${base ?? process.env.SAFETY_BASE ?? "origin/main"}`);
    for (const x of c.files) console.log(`  ${x.cls}  ${x.path}`);
    return 0;
  }
  const results = runChecks(ctx, { main: ALLOWED_CHANNELS, pro: PRO_ALLOWED });
  const total = results.reduce((n, r) => n + r.findings.length, 0);
  if (argv.includes("--json")) {
    console.log(JSON.stringify({ ok: total === 0, results }, null, 1));
    return total === 0 ? 0 : 1;
  }
  const cls = reg ? classifyChange(reg.crit, ctx.changed).cls : "?";
  console.log(`safety gate: change class ${cls}, ${ctx.changed.length} changed file(s), ${reg?.reqs.length ?? "?"} requirements, ${reg?.hazards.length ?? "?"} hazards`);
  for (const r of results) {
    console.log(`${r.findings.length === 0 ? "PASS" : "FAIL"}  ${r.name}${r.findings.length ? ` (${r.findings.length})` : ""}`);
    for (const x of r.findings) console.log(`      [${x.check}] ${x.message}`);
  }
  if (reg) {
    const by = (s: string): number => reg.reqs.filter((r) => r.status === s).length;
    console.log(`requirements: ${by("tested")} tested, ${by("partial")} partial, ${by("untested")} untested (waived), ${by("manual")} manual (human step, not machine-proven)`);
  }
  console.log(total === 0 ? "safety gate: PASS" : `safety gate: FAIL, ${total} finding(s). Nothing merges until this is empty.`);
  return total === 0 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exitCode = main(process.argv.slice(2));
