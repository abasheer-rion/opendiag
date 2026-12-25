/**
 * Type-checks the five TypeScript projects at the same time. Same five checks as before, same flags, same files: only the order of
 * waiting changes. It fails when any one of them fails, and prints each project's own output under its name.
 */
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PROJECTS = ["tsconfig.json", "packages/app/tsconfig.json", "packages/desktop/tsconfig.json", "packages/site/tsconfig.json", "packages/ui/tsconfig.json"] as const;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function check(project: string): Promise<{ project: string; code: number | null; out: string }> {
  return new Promise((done) => {
    const p = spawn(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", project], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d: Buffer) => (out += d.toString()));
    p.stderr.on("data", (d: Buffer) => (out += d.toString()));
    p.on("error", (e) => done({ project, code: 1, out: String(e) }));
    p.on("close", (code) => done({ project, code, out }));
  });
}

const results = await Promise.all(PROJECTS.map(check));
let bad = 0;
for (const r of results) {
  if (r.code !== 0) bad++;
  console.log(`${r.code === 0 ? "ok  " : "FAIL"} tsc -p ${r.project}`);
  if (r.out.trim()) console.log(r.out.trimEnd());
}
process.exitCode = bad === 0 ? 0 : 1;
