/**
 * Runs one slice of the whole test suite: `node scripts/test-shard.ts 2/3` runs the second of three slices.
 * The slices are Node's own (--test-shard): every test file lands in exactly one slice, so the three slices together are `pnpm test`.
 * The slice count is written in the CI contract, one job per slice, so dropping a slice is a gate failure, not a silent gap.
 */
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const m = /^(\d{1,2})\/(\d{1,2})$/.exec(process.argv[2] ?? "");
const k = Number(m?.[1]);
const n = Number(m?.[2]);
if (!m || k < 1 || k > n || n > 16) {
  console.error("test-shard: needs K/N, for example 2/3");
  process.exit(1);
}
const r = spawnSync(process.execPath, ["--test", `--test-shard=${k}/${n}`, "packages/*/test/*.test.ts"], { cwd: root, stdio: "inherit" });
process.exitCode = r.status ?? 1;
