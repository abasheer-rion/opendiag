// The Verbau scan table: every module our table knows for the F-series, every module that answered, and a SKIP row for
// each address the scan never sends to. Look only: the scan sends tester present and reads two text values.
import { useEffect } from "react";
import { Button } from "@opendiag/ui";
import { STATUS_TONE, countRows } from "./scan-rules.ts";
import type { ScanReply, ScanRow } from "./scan-rules.ts";
import { ageWord } from "./strip.ts";

export interface ScanState {
  reply: ScanReply | undefined;
  rows: ScanRow[];
  running: boolean;
  error: string;
  run: () => void;
}

export function ScanPane({ scan, now }: { scan: ScanState; now: number }) {
  const { rows, reply, running, error, run } = scan;
  // `s` scans while this tab is open and no field has the keyboard.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (e.key !== "s" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      e.preventDefault();
      run();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [run]);
  const c = countRows(rows);
  return (
    <>
      <p className="ex-line sc-head">
        <Button size="xs" disabled={running} onClick={run} aria-keyshortcuts="s">
          {running ? "WAIT  scanning" : reply ? "scan again  s" : "scan  s"}
        </Button>
        <span className={error ? "t-alert" : "ex-dim"}>{error ? `FAIL  ${error}` : reply ? `${c.ok} OK  ${c.silent} silent  ${c.fail} FAIL  ${c.warn} WARN  ${c.skip} skipped  of ${c.known} known` : "no scan yet  F3 or s to scan"}</span>
      </p>
      {rows.length > 0 && (
        <table className="ex-table sc-table">
          <thead>
            <tr>
              <th>Address</th>
              <th>Short</th>
              <th>What it looks after</th>
              <th>Status</th>
              <th>Reply ms</th>
              <th>Software</th>
              <th>Hardware</th>
              <th title="what the order says">Expected</th>
              <th>Access</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.hex} className={`sc-${r.status.toLowerCase()}`} title={r.reason}>
                <td className="ex-hex">{r.hex}</td>
                <td>{r.short}</td>
                <td className={r.known ? undefined : "ex-dim"} title={r.long}>{r.long}</td>
                <td className={`t-${STATUS_TONE[r.status]}`}>{r.status}</td>
                <td className="ex-hex">{r.ms === null ? "-" : r.ms.toFixed(1)}</td>
                <td className="ex-hex">{r.sw || "-"}</td>
                <td className="ex-hex">{r.hw || "-"}</td>
                <td className="ex-dim">{r.expected}</td>
                <td className={r.protected ? "t-warn" : "ex-dim"}>{r.status === "SKIP" ? "-" : r.protected ? "[X]" : "[R]"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="ex-line ex-dim">
        SILENT is not clean: a module that did not answer counts as unknown to any check. SKIP is never clean either. order is `-` because the car's order is not read in this build.
      </p>
      <p className="ex-src">src pro:scan-read  age {reply ? ageWord(now - reply.at) : "-"}</p>
    </>
  );
}
