/**
 * Branch protection audit. The gate runs inside the pull request, so it cannot make itself mandatory: GitHub's branch rules do
 * that. This reads the rules of the default branch through the GitHub API and fails when any required rule is missing, or when
 * the rules cannot be read at all (protection that cannot be checked is treated as absent).
 *
 *   GH_TOKEN=<token that can read branch protection> node scripts/safety-protection.ts [owner/repo] [branch]
 *
 * Repository and branch default to GITHUB_REPOSITORY_AUDIT or GITHUB_REPOSITORY, and main. Reads only; changes nothing.
 */
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

interface Protection {
  required_status_checks?: { strict?: boolean; contexts?: string[]; checks?: { context: string }[] };
  required_pull_request_reviews?: { require_code_owner_reviews?: boolean; required_approving_review_count?: number; dismiss_stale_reviews?: boolean; require_last_push_approval?: boolean };
  enforce_admins?: { enabled?: boolean };
  allow_force_pushes?: { enabled?: boolean };
  allow_deletions?: { enabled?: boolean };
  required_conversation_resolution?: { enabled?: boolean };
}

/** The rules a protected main must have. Each is a finding when missing. */
export function auditProtection(p: Protection): string[] {
  const out: string[] = [];
  const checks = new Set([...(p.required_status_checks?.contexts ?? []), ...(p.required_status_checks?.checks ?? []).map((c) => c.context)]);
  for (const need of ["safety", "test"]) if (!checks.has(need)) out.push(`the status check "${need}" is not required`);
  if (p.required_status_checks?.strict !== true) out.push("a branch must be up to date with main before it merges (strict status checks)");
  const r = p.required_pull_request_reviews;
  if (!r) out.push("pull requests do not need a review");
  else {
    if (r.require_code_owner_reviews !== true) out.push("a code owner's review is not required (.github/CODEOWNERS would do nothing)");
    if ((r.required_approving_review_count ?? 0) < 1) out.push("fewer than one approving review is required");
    if (r.dismiss_stale_reviews !== true) out.push("an approval is not dismissed when new commits are pushed");
    if (r.require_last_push_approval !== true) out.push("the person who pushed last can approve their own push");
  }
  if (p.enforce_admins?.enabled !== true) out.push("the rules do not apply to administrators");
  if (p.allow_force_pushes?.enabled === true) out.push("force pushes are allowed");
  if (p.allow_deletions?.enabled === true) out.push("deleting the branch is allowed");
  return out;
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  const repo = argv[0] ?? env.GITHUB_REPOSITORY_AUDIT ?? env.GITHUB_REPOSITORY;
  const branch = argv[1] ?? "main";
  const token = env.GH_TOKEN ?? env.GITHUB_TOKEN;
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return console.error("protection audit: no repository (owner/repo)"), 1;
  if (!token) return console.error("protection audit: FAIL, no token. Protection that cannot be read is treated as missing. Set the secret BRANCH_AUDIT_TOKEN (read access to branch protection)."), 1;
  let res: Response;
  try {
    res = await fetch(`https://api.github.com/repos/${repo}/branches/${branch}/protection`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "safety-audit" } });
  } catch (e) {
    return console.error(`protection audit: FAIL, cannot reach GitHub: ${(e as Error).message}`), 1;
  }
  if (res.status === 404) return console.error(`protection audit: FAIL, ${repo}@${branch} has no branch protection (or the token cannot see it)`), 1;
  if (!res.ok) return console.error(`protection audit: FAIL, GitHub answered ${res.status}. The rules could not be read, so they are treated as missing`), 1;
  const findings = auditProtection((await res.json()) as Protection);
  for (const x of findings) console.log(`FAIL: ${x}`);
  console.log(findings.length === 0 ? `protection audit: PASS for ${repo}@${branch}` : `protection audit: FAIL, ${findings.length} rule(s) missing`);
  return findings.length === 0 ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) process.exitCode = await main(process.argv.slice(2));
