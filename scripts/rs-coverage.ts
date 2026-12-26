/**
 * Coverage of the TypeScript ceiling by recorded frames (Rust spike review). Test tooling only: it sends nothing and changes no production file.
 *
 * Replays frame files written by scripts/rs-record.ts through the real `checkFrame` (untapped), checks that the answer still equals the recorded
 * one (same code, same answer), and reports which blocks of `packages/core/src/pro/ceiling.ts` no frame reached. Uses V8 block coverage through
 * `node:inspector`, so nothing is downloaded.
 *
 *   node scripts/rs-coverage.ts <frames.jsonl> [more.jsonl ...] [--require-full]
 *
 * `--require-full` exits 1 if any block of `checkFrame`, `needGrant`, `checkClear` or `checkWrite` has a count of zero.
 */
import { createReadStream, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Session } from "node:inspector/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CEILING = resolve(root, "packages/core/src/pro/ceiling.ts");

const session = new Session();
session.connect();
await session.post("Profiler.enable");
await session.post("Profiler.startPreciseCoverage", { callCount: true, detailed: true });

const { checkFrame } = await import("../packages/core/src/pro/ceiling.ts");
type Grant = NonNullable<Parameters<typeof checkFrame>[2]>;

const fromHex = (h: string): Uint8Array => Uint8Array.from((h.match(/../g) ?? []).map((x) => parseInt(x, 16)));
const num = (x: unknown): number => (x === "NaN" ? Number.NaN : x === "Infinity" ? Number.POSITIVE_INFINITY : x === "-Infinity" ? Number.NEGATIVE_INFINITY : x === "-0" ? -0 : (x as number));

let frames = 0;
let differ = 0;
for (const file of process.argv.slice(2).filter((a) => !a.startsWith("--"))) {
  const grants = new Map<number, Grant>();
  const texts = new Map<number, string>();
  for await (const line of createInterface({ input: createReadStream(file), crlfDelay: Infinity })) {
    if (!line) continue;
    const o = JSON.parse(line) as Record<string, any>;
    if (o.G !== undefined) {
      grants.set(o.G, {
        target: o.target,
        security: o.sec,
        expiresAt: num(o.exp),
        dids: new Map((o.dids as { did: number; len: number; mask: string; saved: string }[]).map((d) => [d.did, { len: d.len, mask: fromHex(d.mask), saved: fromHex(d.saved) }])),
        ...(o.clear ? { clear: { targets: new Set<number>(o.clear) } } : {}),
      });
      continue;
    }
    if (o.P !== undefined) {
      texts.set(o.P, o.text);
      continue;
    }
    const grant = o.g >= 0 ? grants.get(o.g) : undefined;
    const v = checkFrame(num(o.t), fromHex(o.d), grant, num(o.n));
    frames++;
    const same = v.ok ? o.o === 1 : o.o === 0 && o.r === v.reason && texts.get(o.p) === v.plain;
    if (!same) differ++;
  }
}

const { result } = await session.post("Profiler.takePreciseCoverage");
const entry = result.find((r) => r.url.endsWith("/packages/core/src/pro/ceiling.ts"));
if (!entry) throw new Error("rs-coverage: no coverage entry for ceiling.ts");
const src = readFileSync(CEILING, "utf8");
const lineOf = (off: number): number => src.slice(0, off).split("\n").length;
// Functions that decide. changeSpec, clearSpec, restoreSpec and changedBits build grants and are not part of the decision.
const DECIDING = new Set(["checkFrame", "needGrant", "checkClear", "checkWrite"]);
let missed = 0;
for (const fn of entry.functions) {
  if (!DECIDING.has(fn.functionName)) continue;
  for (const r of fn.ranges) {
    if (r.count !== 0) continue;
    missed++;
    const a = lineOf(r.startOffset);
    const b = lineOf(r.endOffset);
    console.log(`  not reached: ${fn.functionName} lines ${a}-${b}: ${src.slice(r.startOffset, Math.min(r.endOffset, r.startOffset + 90)).replace(/\s+/g, " ").trim()}`);
  }
}
console.log(`frames replayed: ${frames}, answers that differ from the recorded ones: ${differ}, blocks never reached: ${missed}`);
session.disconnect();
process.exitCode = differ > 0 || (process.argv.includes("--require-full") && missed > 0) ? 1 : 0;
