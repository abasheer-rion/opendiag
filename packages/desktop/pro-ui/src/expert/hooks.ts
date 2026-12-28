// React glue for the Expert window: state kept above the mode switch so tabs survive a trip to Simple, and the log poll.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LogEntry, LogReply, ProApi, Vehicle } from "../bridge.ts";
import { buildTree } from "./model.ts";
import { buildScanRows } from "./scan-rules.ts";
import { MAX_RULES, Subjects, checkRules, hiddenModules, sameRule } from "./rules-rules.ts";
import type { Rule } from "./rules-rules.ts";
import type { ScanReply, ScanRow } from "./scan-rules.ts";
import type { ScanState } from "./scan-pane.tsx";
import type { TNode } from "./model.ts";
import { initial, reconcile, reduce } from "./state.ts";
import type { Action, ExState } from "./state.ts";
import { join } from "./log.ts";
import { readGerman, writeGerman } from "./mode.ts";
import type { Store } from "./mode.ts";

/**
 * The Verbau scan, kept above the mode switch so a trip to Simple does not lose it. It runs only when asked, and starts
 * over when the car or the connection changes: a table from another car must never stay on screen.
 */
export function useScan(api: ProApi, resetKey: string): ScanState {
  const [reply, setReply] = useState<ScanReply>();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const busy = useRef(false);
  useEffect(() => {
    setReply(undefined);
    setError("");
  }, [resetKey]);
  const run = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    api.scanRead().then(
      (r) => {
        setReply(r);
        setError("");
      },
      (e: unknown) => setError(e instanceof Error ? e.message : "scan failed"),
    ).finally(() => {
      busy.current = false;
      setRunning(false);
    });
  }, [api]);
  const rows = useMemo<ScanRow[]>(() => (reply ? buildScanRows(reply.known, reply.results, reply.excluded, { readSkip: new Set(reply.ruleSkipped ?? []) }) : []), [reply]);
  return { reply, rows, running, error, run };
}

export function useExpertState(vehicle: Vehicle | undefined, scan?: readonly ScanRow[], hidden?: ReadonlySet<number>, store?: Store): { tree: TNode[]; state: ExState; dispatch: (a: Action) => void } {
  const tree = useMemo(() => buildTree(vehicle, scan && scan.length ? scan : undefined, hidden), [vehicle, scan, hidden]);
  const treeRef = useRef(tree);
  treeRef.current = tree;
  const [state, setState] = useState<ExState>(() => ({ ...initial(), ...(readGerman(store) ? { lang: "both" as const } : {}) }));
  // The L key and the Settings switch both end up here, so the choice is remembered either way.
  useEffect(() => writeGerman(store, state.lang !== "en"), [store, state.lang]);
  const dispatch = useCallback((a: Action) => setState((s) => reduce(s, a, treeRef.current)), []);
  // A new scan can remove a module. Its tab closes instead of showing a stale one.
  useEffect(() => setState((s) => reconcile(s, tree)), [tree]);
  return { tree, state, dispatch };
}

/** Polls the frame log while the window is on screen. Look only: the call has no argument but a position. */
export function useFrameLog(api: ProApi, on: boolean): { entries: LogEntry[]; meta: LogReply | undefined; error: string } {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [meta, setMeta] = useState<LogReply>();
  const [error, setError] = useState("");
  const last = useRef(0);
  const more = useRef(false);
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const r = await api.logRead({ since: last.current });
        if (!live) return;
        // A new session starts counting again from one. Start over rather than show a gap.
        if (r.last < last.current) {
          last.current = 0;
          setEntries([]);
        } else {
          // Only as far as this reply went: a long burst comes in several calls, none skipped.
          last.current = r.entries[r.entries.length - 1]?.seq ?? last.current;
          setEntries((old) => join(old, r.entries));
        }
        more.current = r.last > last.current;
        setMeta(r);
        setError("");
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : "log unavailable");
      }
      if (live) timer = setTimeout(() => void tick(), more.current ? 50 : document.hidden ? 3000 : 700);
    };
    void tick();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [api, on]);
  return { entries, meta, error };
}

/** Wall clock that ticks every few seconds, so ages stay true without redrawing on every frame. */
export function useNow(ms = 2000): number {
  const [n, setN] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setN(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return n;
}

/** The rules of this car, as the Rules screen and the panes hold them. The file is main's; this keeps a copy to draw from. */
export interface RulesState {
  list: Rule[];
  vin: string;
  /** Entries of a damaged file that were dropped when it was read. */
  dropped: number;
  error: string;
  hidden: ReadonlySet<number>;
  subjects: Subjects;
  /** Adds one rule. Resolves with a line to show: what happened, or why not. */
  add: (r: Rule) => Promise<string>;
  remove: (i: number) => Promise<string>;
}

export function useRules(api: ProApi, resetKey: string): RulesState {
  const [list, setList] = useState<Rule[]>([]);
  const [vin, setVin] = useState("");
  const [dropped, setDropped] = useState(0);
  const [error, setError] = useState("");
  const subjects = useMemo(() => new Subjects(), []);
  const ref = useRef<Rule[]>([]);
  ref.current = list;
  useEffect(() => {
    let live = true;
    subjects.clear();
    api.rulesRead().then(
      (r) => {
        if (!live) return;
        setList(r.rules);
        setVin(r.vin);
        setDropped(r.dropped);
        setError("");
      },
      (e: unknown) => live && setError(e instanceof Error ? e.message : "could not read the rules"),
    );
    return () => {
      live = false;
    };
  }, [api, resetKey, subjects]);
  const save = useCallback(
    async (next: Rule[]): Promise<string> => {
      const c = checkRules(next);
      if (!c.ok) return c.why;
      try {
        const r = await api.rulesSave({ rules: c.rules });
        setList(r.rules);
        setVin(r.vin);
        setDropped(r.dropped);
        setError("");
        return "";
      } catch (e) {
        return e instanceof Error ? e.message : "could not save the rules";
      }
    },
    [api],
  );
  const add = useCallback(
    async (r: Rule): Promise<string> => {
      if (ref.current.some((x) => sameRule(x, r))) return "that rule is already there";
      if (ref.current.length >= MAX_RULES) return `${MAX_RULES} rules is the most`;
      return (await save([...ref.current, r])) || "rule added";
    },
    [save],
  );
  const remove = useCallback(async (i: number): Promise<string> => (await save(ref.current.filter((_, k) => k !== i))) || "rule removed", [save]);
  const hidden = useMemo(() => hiddenModules(list), [list]);
  return { list, vin, dropped, error, hidden, subjects, add, remove };
}
