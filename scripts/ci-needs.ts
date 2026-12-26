/**
 * The last job of a group. It succeeds only when every job it waits for succeeded.
 *
 *   NEEDS='<toJSON(needs)>' node scripts/ci-needs.ts job-a job-b ...
 *
 * Why: a required check named "test" or "safety" must report on every run. A job that depends on others is SKIPPED when one of
 * them fails, and GitHub counts a skipped required check as passing. So this job runs always (the one allowed "if: always()")
 * and fails unless each named job is present and its result is exactly "success". A missing job, "skipped" and "cancelled" all fail.
 */
export function judge(needsJson: string | undefined, expected: readonly string[]): string[] {
  const problems: string[] = [];
  if (expected.length === 0) return ["no job names were given, so nothing was checked"];
  let needs: Record<string, { result?: string }> = {};
  try {
    needs = JSON.parse(needsJson ?? "") as Record<string, { result?: string }>;
  } catch {
    return ["NEEDS is missing or is not JSON"];
  }
  if (needs === null || typeof needs !== "object" || Array.isArray(needs)) return ["NEEDS is not a list of jobs"];
  for (const name of expected) {
    const r = Object.hasOwn(needs, name) ? needs[name]?.result : undefined;
    if (r !== "success") problems.push(`${name}: ${r ?? "not reported"}`);
  }
  for (const name of Object.keys(needs)) if (!expected.includes(name)) problems.push(`${name}: reported but not named on the command line, so the contract and the workflow differ`);
  return problems;
}

export function main(argv: string[], env: NodeJS.ProcessEnv): number {
  const problems = judge(env.NEEDS, argv);
  for (const p of problems) console.log(`FAIL: ${p}`);
  console.log(problems.length === 0 ? `all ${argv.length} job(s) passed: ${argv.join(", ")}` : "a job this check waits for did not pass");
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) process.exitCode = main(process.argv.slice(2), process.env);
