// Rules for the Verbau scan table (what is fitted): one row per module the scan knows for the F-series, per module that
// answered, and a SKIP row for every address the scan does not send to. Plain TypeScript with no imports, so the window
// and the main process run the same code and the tests run it on plain Node.
// Nothing here talks to the car. The checklist does not read this file either (a test checks that), so a display rule
// can never make a check pass.

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");
export const hexAddr = (n: number): string => `0x${hex2(n)}`;

/** An address from our own module table. */
export interface KnownModule {
  address: number;
  short: string;
  /** Our wording of what the module does. */
  long: string;
  safety: "safety-critical" | "caution" | "standard";
  confidence: "high" | "medium" | "low";
  /** The module is on the protected list: look only here, whatever else is true. */
  protected: boolean;
}

/** What one look at one address found. */
export interface ScanResult {
  address: number;
  answered: boolean;
  /** Time from the request to the answer, or the wait that ran out. */
  ms: number;
  /** Software and hardware text when the module gave it, else empty. */
  sw: string;
  hw: string;
}

export interface ScanReply {
  /** When the scan finished, ms since 1970. */
  at: number;
  known: KnownModule[];
  results: ScanResult[];
  /** Addresses the scan never sends to, whatever the range: the broadcast and the tester block. */
  excluded: number[];
  /** True when the order was read from the car. It never is in this build: the expected column says `-`. */
  orderRead: boolean;
  /** Addresses a read-skip rule kept out of this scan. They were not asked. */
  ruleSkipped?: number[];
}

/** `OK` answered. `SILENT` did not, and nothing says it should. `FAIL` the order says it is fitted and it is silent. `WARN` answered, the order does not list it. `SKIP` not asked. */
export type ScanStatus = "OK" | "SILENT" | "FAIL" | "WARN" | "SKIP";

export interface ScanRow {
  address: number;
  /** `0x40`, or `0xF0-0xFF` for a block of skipped addresses. */
  hex: string;
  span: number;
  short: string;
  long: string;
  known: boolean;
  safety: KnownModule["safety"] | "unknown";
  confidence: KnownModule["confidence"] | "none";
  protected: boolean;
  status: ScanStatus;
  /** `rule` is a read-skip rule of the owner's, `scan` is an address the scan never sends to. */
  skippedBy: "scan" | "rule" | null;
  ms: number | null;
  sw: string;
  hw: string;
  /** What the order says: `yes`, `no`, or `-` when the order was not read. */
  expected: "yes" | "no" | "-";
  reason: string;
}

export interface BuildOptions {
  /** Addresses the order lists as fitted. Undefined: the order was not read. */
  expected?: ReadonlySet<number> | undefined;
  /** Addresses the owner turned into read-skip rules. The row is drawn as SKIP and carries no answer. */
  readSkip?: ReadonlySet<number> | undefined;
}

type Base = Omit<ScanRow, "status" | "skippedBy" | "ms" | "sw" | "hw" | "reason">;

const SKIPPED = { ms: null, sw: "", hw: "" } as const;

/** Rows in address order, skipped blocks included. */
export function buildScanRows(known: readonly KnownModule[], results: readonly ScanResult[], excluded: readonly number[], o: BuildOptions = {}): ScanRow[] {
  const byAddr = new Map<number, ScanResult>(results.map((r) => [r.address, r]));
  const skip = new Set(excluded);
  const rows: ScanRow[] = [];
  const seen = new Set<number>();
  const exp = (a: number): ScanRow["expected"] => (o.expected ? (o.expected.has(a) ? "yes" : "no") : "-");
  const base = (a: number, k: KnownModule | undefined): Base => ({
    address: a,
    hex: hexAddr(a),
    span: 1,
    short: k?.short ?? "?",
    long: k?.long ?? "not in our module list",
    known: k !== undefined,
    safety: k?.safety ?? "unknown",
    confidence: k?.confidence ?? "none",
    protected: k?.protected ?? false,
    expected: exp(a),
  });

  for (const k of known) {
    if (seen.has(k.address)) continue;
    seen.add(k.address);
    const b = base(k.address, k);
    if (skip.has(k.address)) rows.push({ ...b, ...SKIPPED, status: "SKIP", skippedBy: "scan", reason: "reserved address, the scan never sends to it" });
    else if (o.readSkip?.has(k.address)) rows.push({ ...b, ...SKIPPED, status: "SKIP", skippedBy: "rule", reason: "read-skip rule" });
    else {
      const r = byAddr.get(k.address);
      rows.push(r ? fromResult(b, r, o) : { ...b, ...SKIPPED, status: "SKIP", skippedBy: "scan", reason: "not asked in this scan" });
    }
  }
  // Answered, but not in our table: still a row, so nothing that answers is hidden.
  for (const r of results) {
    if (seen.has(r.address) || !r.answered) continue;
    seen.add(r.address);
    const b = base(r.address, undefined);
    rows.push(o.readSkip?.has(r.address) ? { ...b, ...SKIPPED, status: "SKIP", skippedBy: "rule", reason: "read-skip rule" } : fromResult(b, r, o));
  }
  // Skipped blocks, one row each, never one row per address.
  if (skip.has(0xdf) && !seen.has(0xdf)) rows.push({ ...base(0xdf, undefined), short: "ALL", long: "broadcast address", ...SKIPPED, status: "SKIP", skippedBy: "scan", reason: "reserved address, the scan never sends to it", expected: "-" });
  const tester = excluded.filter((a) => a >= 0xf0 && a <= 0xff && !seen.has(a));
  if (tester.length) rows.push({ ...base(0xf0, undefined), hex: "0xF0-0xFF", span: tester.length, short: "TESTER", long: "tester addresses", ...SKIPPED, status: "SKIP", skippedBy: "scan", reason: "reserved for testers, the scan never sends to them", expected: "-" });
  return rows.sort((a, b) => a.address - b.address);
}

function fromResult(b: Base, r: ScanResult, o: BuildOptions): ScanRow {
  if (r.answered) {
    const unexpected = o.expected !== undefined && b.expected === "no";
    return { ...b, status: unexpected ? "WARN" : "OK", skippedBy: null, ms: r.ms, sw: r.sw, hw: r.hw, reason: unexpected ? "answered, the order does not list it" : "" };
  }
  const missing = b.expected === "yes";
  return { ...b, status: missing ? "FAIL" : "SILENT", skippedBy: null, ms: r.ms, sw: "", hw: "", reason: missing ? "the order says it is fitted, it did not answer" : "no answer: not fitted, asleep or off the bus" };
}

export type ScanVerdict = "pass" | "unknown" | "fail";

/**
 * What a row may count as for a check. A skipped row is `unknown`, a silent one is `unknown`, and neither is ever clean:
 * only an answer passes. The real checklist reads the car itself and never this table.
 */
export function checklistVerdict(r: ScanRow): ScanVerdict {
  if (r.status === "SKIP") return "unknown";
  if (r.status === "FAIL") return "fail";
  if (r.status === "SILENT") return "unknown";
  return "pass";
}

export interface ScanCounts {
  ok: number;
  silent: number;
  fail: number;
  warn: number;
  skip: number;
  known: number;
}

export function countRows(rows: readonly ScanRow[]): ScanCounts {
  const c: ScanCounts = { ok: 0, silent: 0, fail: 0, warn: 0, skip: 0, known: 0 };
  for (const r of rows) {
    if (r.status === "OK") c.ok++;
    else if (r.status === "SILENT") c.silent++;
    else if (r.status === "FAIL") c.fail++;
    else if (r.status === "WARN") c.warn++;
    else c.skip += r.span;
    if (r.known) c.known++;
  }
  return c;
}

export const STATUS_TONE: Record<ScanStatus, "ok" | "warn" | "alert" | "neutral"> = { OK: "ok", WARN: "warn", FAIL: "alert", SILENT: "neutral", SKIP: "neutral" };
