// The log pane's rows and how new entries join the old ones. Plain TypeScript, tested on plain Node.
import type { LogEntry } from "../bridge.ts";

/** How many rows the window keeps. The main process keeps more; this is only what is drawn. */
export const KEEP = 600;

/** Adds newer entries to the end, drops the oldest past `KEEP`, and never repeats a sequence number. */
export function join(old: readonly LogEntry[], fresh: readonly LogEntry[]): LogEntry[] {
  const last = old[old.length - 1]?.seq ?? 0;
  const add = fresh.filter((e) => e.seq > last);
  if (!add.length) return old as LogEntry[];
  const all = [...old, ...add];
  return all.length > KEEP ? all.slice(all.length - KEEP) : all;
}

export const clock = (t: number): string => {
  const d = new Date(t);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
};

export const DIR: Record<LogEntry["dir"], string> = { tx: "TX", rx: "RX", err: "ERR", evt: "---" };
export const targetHex = (t: number | null): string => (t === null ? "" : t.toString(16).toUpperCase().padStart(2, "0"));
export const rowTone = (e: LogEntry): "ok" | "alert" | "warn" | "neutral" => (e.dir === "err" ? "alert" : e.dir === "rx" && e.decode.startsWith("no ") ? "warn" : e.dir === "tx" && e.changes ? "warn" : "neutral");

/** The line under the log's title: how much is kept and whether the chain still holds. */
export function chainLine(r: { count: number; cap: number; dropped: number; head: string; chainOk: boolean; badSeq?: number }): string {
  const base = `${r.count}/${r.cap}${r.dropped ? `  dropped ${r.dropped}` : ""}  head ${r.head.slice(0, 8)}`;
  return r.chainOk ? `chain ok  ${base}` : `chain BROKEN at ${r.badSeq ?? "?"}  ${base}`;
}
