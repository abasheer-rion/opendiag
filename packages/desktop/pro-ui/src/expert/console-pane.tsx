// The frame console of one module (Rohdaten): every frame the guarded link carried, filtered, taken apart byte by byte, and
// one box to ask a module one frame from a short list of reads. Look only. A frame that could change the car is refused here
// and again in main, the console is off while any job holds the car, and there is no script, list or repeat.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { LogEntry, LogReply, ProApi, Status } from "../bridge.ts";
import { COMPOSE_GAP_MS, DIRS, MAX_FRAME, NO_FILTER, composeCheck, consoleOff, exportText, filterActive, filterFrames, hexOfBytes, isNegative, pairOf, parseFrameText, pieces } from "./console-rules.ts";
import type { Dir, Filter, LookFrameReply } from "./console-rules.ts";
import { hexDump } from "./did-rules.ts";
import { DIR, clock, targetHex } from "./log.ts";

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");
/** Rows drawn. The window keeps more; the table shows the newest. */
const SHOWN = 300;

function Row({ e, on, onPick }: { e: LogEntry; on: boolean; onPick: (seq: number) => void }) {
  const tone = e.dir === "err" || isNegative(e) ? "alert" : e.changes ? "warn" : "neutral";
  return (
    <tr className={`co-r d-${e.dir} t-${tone}${on ? " is-on" : ""}`}>
      <td>
        <button type="button" className="co-id ex-hex" data-seq={e.seq} aria-current={on ? "true" : undefined} onFocus={() => onPick(e.seq)} onClick={() => onPick(e.seq)}>
          {e.seq}
        </button>
      </td>
      <td className="ex-dim ex-hex">{clock(e.t)}</td>
      <td>{DIR[e.dir]}</td>
      <td className="ex-hex">{targetHex(e.target)}</td>
      <td className="ex-hex co-hex" title={e.hex}>{e.hex}</td>
      <td className="ex-dim ex-hex">{e.ms === null ? "" : e.ms.toFixed(1)}</td>
      <td className="co-dec" title={e.decode}>
        {e.changes ? "[W] " : ""}
        {e.decode}
      </td>
    </tr>
  );
}

function Detail({ e, entries }: { e: LogEntry | undefined; entries: readonly LogEntry[] }) {
  if (!e) return <p className="ex-line ex-dim">no frame chosen  Up and Down in the table</p>;
  const parts = pieces(e);
  const other = pairOf(entries, e.seq);
  return (
    <div className="co-detail">
      <div>
        <p className="ex-line">
          <span className="ex-dim">#{e.seq}  {clock(e.t)}  {DIR[e.dir]}  to/from </span>
          <span className="ex-hex">{targetHex(e.target) || "-"}</span>
          <span className="ex-dim">  {e.ms === null ? "" : `${e.ms.toFixed(1)} ms  `}hash {e.hash}</span>
        </p>
        <p className="ex-line">{e.decode}</p>
        {e.changes && <p className="ex-line t-warn">[W] the link marked this request as one that changes the car</p>}
        {e.hidden > 0 && <p className="ex-line t-info">{e.hidden} data byte{e.hidden === 1 ? "" : "s"} hidden: unlock and authentication data is never stored</p>}
        {parts.map((p) => (
          <p key={`${p.at}-${p.bytes}`} className="ex-line co-pc">
            <span className="ex-dim">{p.at < 0 ? "" : String(p.at).padStart(2, "0")}</span>
            <span className="ex-hex">{p.bytes}</span>
            <span>{p.what}</span>
          </p>
        ))}
        {other && (
          <p className="ex-line ex-dim">
            {e.dir === "tx" ? "answer" : "asked by"} #{other.seq}  {other.hex || other.decode}
          </p>
        )}
      </div>
      <div>
        {hexDump(e.hex.replace(/…\+\d+$/, "")).map((r) => (
          <p key={r.offset} className="ex-line dd-dr">
            <span className="ex-dim">{r.offset}</span>
            <span className="ex-hex">{r.bytes.join(" ")}</span>
            <span className="ex-dim">{r.ascii}</span>
          </p>
        ))}
      </div>
    </div>
  );
}

export function ConsolePane({ api, address, title, status, entries, meta, protectedModule, now }: { api: ProApi; address: number; title: string; status?: Status; entries: readonly LogEntry[]; meta?: LogReply; protectedModule: boolean; now: number }) {
  const [filter, setFilter] = useState<Filter>(() => ({ ...NO_FILTER, target: hex2(address) }));
  const [sel, setSel] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<{ tone: string; line: string }>({ tone: "dim", line: "" });
  const [exp, setExp] = useState("");
  const body = useRef<HTMLTableSectionElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const input = useRef<HTMLInputElement>(null);
  const exportBox = useRef<HTMLTextAreaElement>(null);

  // Another module is another console: it starts on that module's frames.
  useEffect(() => {
    setFilter((f) => ({ ...f, target: hex2(address) }));
    setSel(null);
    setReply({ tone: "dim", line: "" });
    setExp("");
  }, [address]);

  const { shown, hidden } = useMemo(() => filterFrames(entries, filter), [entries, filter]);
  const rows = shown.length > SHOWN ? shown.slice(shown.length - SHOWN) : shown;
  const chosen = sel === null ? undefined : entries.find((e) => e.seq === sel);

  // Follow the newest frame unless the owner moved off the end.
  useEffect(() => {
    const el = box.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [rows.length]);

  // While the owner is composing, the line that says yes or no and the answer stay on screen, whatever the table above holds.
  const replyEl = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (document.activeElement === input.current) replyEl.current?.scrollIntoView({ block: "nearest" });
  }, [text, reply]);

  const off = status
    ? consoleOff({ connected: status.connected, jobPhase: status.job ? `${status.job.kind} ${status.job.phase}` : null, busy: status.busy, lock: status.carLock.state, lockMessage: status.carLock.message })
    : "no answer from the app yet";
  const parsed = parseFrameText(text);
  const verdict = parsed.ok ? composeCheck({ bytes: parsed.bytes, protectedModule, realCar: status?.stage === "car" }) : undefined;
  const typed = text.trim() === "";
  const canAsk = !off && !busy && parsed.ok && verdict?.allowed === true;

  const ask = useCallback(async () => {
    if (!canAsk || !parsed.ok) return;
    setBusy(true);
    setReply({ tone: "dim", line: `WAIT  asking ${hex2(address)}  ${hexOfBytes(parsed.bytes)}` });
    try {
      const r: LookFrameReply = await api.lookFrame({ target: address, frame: text });
      const line = r.kind === "ok" ? `OK  ${r.response || "-"}  ${r.ms.toFixed(1)} ms  ${r.reading}` : r.kind === "nrc" ? `NRC ${hex2(r.nrc ?? 0)}  ${r.name}  ${r.ms.toFixed(1)} ms  ${r.reading}` : `no answer in time  ${r.ms.toFixed(1)} ms`;
      setReply({ tone: r.kind === "ok" ? "ok" : r.kind === "nrc" ? "warn" : /^3E 80$/i.test(r.request) ? "dim" : "alert", line });
    } catch (e) {
      setReply({ tone: "alert", line: `refused  ${e instanceof Error ? e.message : "not asked"}` });
    } finally {
      setBusy(false);
    }
  }, [api, address, canAsk, parsed, text]);

  const toggleDir = (d: Dir) => setFilter((f) => ({ ...f, dirs: f.dirs.includes(d) ? f.dirs.filter((x) => x !== d) : DIRS.filter((x) => x === d || f.dirs.includes(x)) }));

  const move = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const all = [...(body.current?.querySelectorAll<HTMLButtonElement>("button.co-id") ?? [])];
    if (!all.length) return;
    const i = all.findIndex((b) => b === document.activeElement);
    const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : Math.max(0, Math.min(all.length - 1, (i < 0 ? all.length : i) + (e.key === "ArrowDown" ? 1 : -1)));
    e.preventDefault();
    all[to]?.focus();
  };

  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.key === "c") input.current?.focus();
      else if (e.key === "e") setExp((x) => (x ? "" : "open"));
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  useEffect(() => {
    if (exp) exportBox.current?.select();
  }, [exp]);
  const exportBody = exp ? exportText(shown, meta, filter) : "";

  return (
    <div className="co">
      <p className="ex-line fl-head">
        <span>{title}</span>
        <span>{shown.length} of {entries.length} frames</span>
        <span className="ex-dim">{hidden} filtered out</span>
        <span className="ex-dim">log {meta ? (meta.chainOk ? "chain ok" : "chain BROKEN") : "-"}  age {meta ? "live" : "-"}</span>
      </p>
      <p className="ex-line fl-tools co-filter" role="group" aria-label="Filter frames">
        <label className="fl-find">
          <span className="ex-dim">find</span>
          <input className="lk-in" value={filter.text} onChange={(e) => setFilter((f) => ({ ...f, text: e.target.value }))} placeholder="hex or text" spellCheck={false} autoComplete="off" aria-label="Find in frames" />
        </label>
        <label className="fl-find">
          <span className="ex-dim">module</span>
          <input className="lk-in lk-in-s" value={filter.target} onChange={(e) => setFilter((f) => ({ ...f, target: e.target.value.replace(/[^0-9A-Fa-f]/g, "").slice(0, 2).toUpperCase() }))} placeholder="all" spellCheck={false} aria-label="Module address, two hex digits, empty for all" />
        </label>
        {DIRS.map((d) => (
          <label key={d} className="fl-chk">
            <input type="checkbox" checked={filter.dirs.includes(d)} onChange={() => toggleDir(d)} />
            <span>{DIR[d]}</span>
          </label>
        ))}
        <label className="fl-chk">
          <input type="checkbox" checked={filter.negOnly} onChange={(e) => setFilter((f) => ({ ...f, negOnly: e.target.checked }))} />
          <span>no and errors</span>
        </label>
        <label className="fl-chk">
          <input type="checkbox" checked={filter.changesOnly} onChange={(e) => setFilter((f) => ({ ...f, changesOnly: e.target.checked }))} />
          <span>[W] only</span>
        </label>
        <label className="fl-find">
          <span className="ex-dim">slow ms</span>
          <input className="lk-in lk-in-s" inputMode="numeric" value={filter.slowMs || ""} onChange={(e) => setFilter((f) => ({ ...f, slowMs: Math.max(0, Math.min(99999, Number(e.target.value.replace(/\D/g, "")) || 0)) }))} placeholder="0" aria-label="Only replies at least this slow, in ms" />
        </label>
        <button type="button" className="lk-btn" disabled={!filterActive(filter)} onClick={() => setFilter({ ...NO_FILTER })}>
          all frames
        </button>
        <button type="button" className="lk-btn" onClick={() => setExp((x) => (x ? "" : "open"))} aria-keyshortcuts="e">
          export  e
        </button>
      </p>

      <div ref={box} className="co-box" onScroll={(ev) => { const el = ev.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}>
        <table className="ex-table co-table" aria-label={`Frames of ${title}`}>
          <thead>
            <tr>
              <th>#</th>
              <th>time</th>
              <th>dir</th>
              <th>to</th>
              <th>hex</th>
              <th>ms</th>
              <th>reading</th>
            </tr>
          </thead>
          <tbody ref={body} data-own-arrows onKeyDown={move}>
            {rows.map((e) => (
              <Row key={e.seq} e={e} on={e.seq === sel} onPick={setSel} />
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={7} className="ex-dim">
                  {entries.length === 0 ? "no frames yet  F3 to scan" : "no frame matches  press all frames"}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Detail e={chosen} entries={entries} />

      <h2 className="fl-h2">ask one frame  c</h2>
      <p className="ex-line fl-tools">
        <span className="ex-dim ex-hex">{hex2(address)}</span>
        <input
          ref={input}
          className="lk-in co-in"
          value={text}
          maxLength={120}
          disabled={Boolean(off)}
          onChange={(e) => setText(e.target.value.replace(/[\r\n]+/g, " "))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void ask();
            } else if (e.key === "Escape") {
              setText("");
              e.currentTarget.blur();
            }
          }}
          placeholder="22 F1 90"
          spellCheck={false}
          autoComplete="off"
          aria-label="One frame in hex"
          aria-keyshortcuts="c"
        />
        <button type="button" className="lk-btn lk-go" disabled={!canAsk} onClick={() => void ask()}>
          ask  Enter
        </button>
      </p>
      <p className={`ex-line co-why ${off ? "t-warn" : typed ? "ex-dim" : !parsed.ok ? "t-warn" : verdict?.allowed ? "ex-dim" : "t-alert"}`} role="status">
        {off ? `console off: ${off}` : typed ? `one frame, at most ${MAX_FRAME} bytes, one every ${COMPOSE_GAP_MS} ms. Reads only: 19  22  3E  10 01  OBD 01 02 03 07 09 0A` : !parsed.ok ? parsed.why : verdict?.allowed ? `reads: ${verdict.reads}` : `refused: ${verdict?.why}`}
      </p>
      <p ref={replyEl} className={`ex-line co-reply ${reply.tone === "dim" ? "ex-dim" : `t-${reply.tone}`}`} role="status">
        {reply.line || "\u00a0"}
      </p>
      {exp && (
        <>
          <p className="ex-line ex-dim">export of the {shown.length} frames shown, hex redacted again on the way out. Hide and skip rules are never applied to it. Select all and copy.</p>
          <textarea ref={exportBox} className="lk-exp co-exp" readOnly value={exportBody} aria-label="Frame export" />
        </>
      )}
      <p className="ex-src">src pro:log-read, pro:look-frame  now {clock(now)}  the log pane and this table always show every frame the log holds. Unlock data is never stored.</p>
    </div>
  );
}
