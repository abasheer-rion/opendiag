// The data browser of one module (Istwerte): data identifiers read with 0x22 and nothing else, the reply as bytes first,
// a reading beside it only where a rule allows one, and the rest left unknown. Look only: no control here can send anything
// but a read of identifiers, and a probe runs only inside the limits in did-rules.ts.
import { hidesDid } from "./rules-rules.ts";
import { Button } from "@opendiag/ui";
import type { Rule, Subjects } from "./rules-rules.ts";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { ProApi } from "../bridge.ts";
import { PROBE, STOP_WORDS, STANDARD_DIDS, bitView, bytesOf, decodeDid, didHex, hexDump, listFor, nameCell, parseDid, probeAllowed, readAllowed, readTone, views } from "./did-rules.ts";
import type { DidRead, PackDid } from "./did-rules.ts";
import type { PackDidRow } from "./source-rules.ts";
import { clock } from "./log.ts";
import type { Lang } from "./model.ts";
import { ageWord } from "./strip.ts";

interface Held {
  read: DidRead;
  at: number;
}

/** What this window has read of each module, kept across tabs while the window is open and dropped when the car changes. */
const held = new Map<string, Map<number, Held>>();

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");
const short = (hex: string, n = 12): string => {
  const b = hex.split(" ").filter(Boolean);
  return b.length > n ? `${b.slice(0, n).join(" ")} +${b.length - n}` : hex;
};

function Dump({ hex, did, pick, onPick }: { hex: string; did: number; pick: number | null; onPick: (i: number) => void }) {
  const rows = hexDump(hex);
  const b = bytesOf(hex);
  return (
    <div className="dd-dump">
      {rows.map((r, ri) => (
        <p key={r.offset} className="ex-line dd-dr">
          <span className="ex-dim">{r.offset}</span>
          <span className="dd-bytes">
            {r.bytes.map((x, i) => (
              <button key={i} type="button" className={`dd-b ex-hex${pick === ri * 16 + i ? " is-on" : ""}`} onClick={() => onPick(ri * 16 + i)} aria-label={`byte ${ri * 16 + i} of ${didHex(did)}, ${x}`}>
                {x}
              </button>
            ))}
          </span>
          <span className="ex-dim">{r.ascii}</span>
        </p>
      ))}
      {pick !== null && b[pick] !== undefined && (
        <div className="dd-bits">
          <p className="ex-line ex-dim">
            byte {pick}  {hex2(b[pick] as number)}  bits, high first
          </p>
          <p className="ex-line dd-cells">
            {bitView(b[pick] as number).map((c) => (
              <span key={c.bit} className={`dd-cell${c.set ? " is-set" : ""}`} title={c.name}>
                <i>{c.bit}</i>
                {c.set ? "1" : "0"}
              </span>
            ))}
          </p>
          <p className="ex-line ex-dim">no pack names a single bit of this identifier: every bit is unknown.</p>
        </div>
      )}
    </div>
  );
}

export function DidPane({ api, address, title, protectedModule, realCar, vin, lang, now, rules = [], subjects, hint }: { api: ProApi; address: number; title: string; protectedModule: boolean; realCar: boolean; vin: string; lang: Lang; now: number; rules?: readonly Rule[]; subjects?: Subjects; hint?: { did?: number; n: number } }) {
  const store = `${vin}|${address}`;
  const [packDids, setPackDids] = useState<PackDidRow[]>([]);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState<"" | "read" | "probe">("");
  const [msg, setMsg] = useState<{ tone: string; text: string }>({ tone: "dim", text: "" });
  const [open, setOpen] = useState<number | null>(null);
  const [pickByte, setPickByte] = useState<number | null>(null);
  const [one, setOne] = useState("");
  const [from, setFrom] = useState("F100");
  const [to, setTo] = useState("F1FF");
  const [typed, setTyped] = useState<number[]>([]);
  const body = useRef<HTMLTableSectionElement>(null);
  const oneEl = useRef<HTMLInputElement>(null);
  const bump = () => setTick((n) => n + 1);

  // The held readings belong to one car and one module. Another car starts clean.
  useEffect(() => {
    for (const k of [...held.keys()]) if (!k.startsWith(`${vin}|`)) held.delete(k);
    setOpen(null);
    setPickByte(null);
    setTyped([]);
    setMsg({ tone: "dim", text: "" });
  }, [vin, address]);
  useEffect(() => {
    let live = true;
    api.sourcesRead().then((r) => live && setPackDids(r.packDids.filter((p) => p.address === address)), () => undefined);
    return () => {
      live = false;
    };
  }, [api, address]);

  const mine = (): Map<number, Held> => {
    let m = held.get(store);
    if (!m) {
      m = new Map();
      held.set(store, m);
    }
    return m;
  };
  const merge = (reads: readonly DidRead[], keep: (r: DidRead) => boolean, at: number): void => {
    const m = mine();
    for (const r of reads) if (keep(r)) m.set(r.did, { read: r, at });
    bump();
  };

  const listed = useMemo(() => listFor(packDids.map((p) => p.did)), [packDids]);
  const known = useMemo(() => new Map(packDids.map((p) => [p.did, { label: p.label, length: p.length, pack: p.pack, confidence: p.confidence, simulatorOnly: p.simulatorOnly } satisfies PackDid])), [packDids]);

  const fail = (e: unknown) => setMsg({ tone: "alert", text: `FAIL  ${e instanceof Error ? e.message : "read failed"}` });
  const readDids = useCallback(
    async (dids: number[], what: string) => {
      setBusy("read");
      setMsg({ tone: "dim", text: `WAIT  ${what}` });
      try {
        const r = await api.valueRead({ target: address, dids });
        merge(r.reads, () => true, r.at);
        const ok = r.reads.filter((x) => x.ok).length;
        setMsg({ tone: r.stopped === "done" ? "dim" : "warn", text: `${ok} of ${dids.length} read${r.stopped === "done" ? "" : `  STOPPED: ${r.stopWhy}`}` });
      } catch (e) {
        fail(e);
      } finally {
        setBusy("");
      }
    },
    // `merge` only touches the module-level store and a counter.
    [api, address, store],
  );
  const readAll = useCallback(() => void readDids([...new Set([...listed, ...typed])].slice(0, 32), `reading ${Math.min(32, listed.length + typed.length)} identifiers`), [readDids, listed, typed]);

  const readOne = useCallback(() => {
    const d = parseDid(one);
    if (d === undefined) return setMsg({ tone: "warn", text: "four hex digits, e.g. F190" });
    const a = readAllowed({ did: d, protectedModule, realCar });
    if (!a.allowed) return setMsg({ tone: "warn", text: `refused: ${a.why}` });
    setTyped((t) => (t.includes(d) ? t : [...t, d]));
    setOne("");
    void readDids([d], `reading ${didHex(d)}`);
  }, [one, protectedModule, realCar, readDids]);

  const f = parseDid(from);
  const t = parseDid(to);
  const policy = f === undefined || t === undefined ? { allowed: false, why: "from and to are four hex digits each." } : probeAllowed({ from: f, to: t, protectedModule, realCar, busy: busy !== "" });
  const probe = useCallback(async () => {
    if (f === undefined || t === undefined || !policy.allowed) return;
    setBusy("probe");
    setMsg({ tone: "dim", text: `WAIT  probing ${didHex(f)} to ${didHex(t)}. x stops it` });
    try {
      const r = await api.valueProbe({ target: address, from: f, to: t });
      // Only identifiers that exist are kept: an answer, or "locked". "No such identifier" is the normal case and is only counted.
      merge(r.reads, (x) => x.ok || (x.kind === "nrc" && x.nrc === 0x33), r.at);
      const hits = r.reads.filter((x) => x.ok).length;
      const none = r.reads.filter((x) => !x.ok && x.kind === "nrc" && x.nrc === 0x31).length;
      setMsg({ tone: r.stopped === "done" ? "ok" : "warn", text: `probe ${didHex(r.from)}-${didHex(r.to)}: ${r.asked} asked  ${hits} answered  ${none} not offered  ${(r.ms / 1000).toFixed(1)} s${r.stopped === "done" ? "" : `  STOPPED: ${r.stopWhy}`}` });
    } catch (e) {
      fail(e);
    } finally {
      setBusy("");
    }
  }, [api, address, f, t, policy.allowed, store]);
  const stop = useCallback(() => void api.valueStop().then((r) => setMsg({ tone: "warn", text: r.stopping ? "stopping after this identifier" : "nothing is running" }), fail), [api]);

  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.key === "r" && busy === "") readAll();
      else if (e.key === "p" && busy === "") void probe();
      else if (e.key === "x") stop();
      else if (e.key === "d") oneEl.current?.focus();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [readAll, probe, stop, busy]);

  const every = useMemo(() => {
    void tick;
    const m = held.get(store);
    const dids = new Set<number>([...listed, ...typed, ...(m ? m.keys() : [])]);
    return [...dids].sort((a, b) => a - b).map((did) => ({ did, h: m?.get(did) }));
  }, [store, tick, listed, typed]);
  // A hide rule leaves a row out of this table only. The identifier is still read and still counted, and the line below says how many.
  const rows = useMemo(() => every.filter((r) => !hidesDid(rules, address, r.did)), [every, rules, address]);
  const ruleHidden = every.length - rows.length;
  useEffect(() => {
    subjects?.noteDids(address, every.map((r) => r.did));
  }, [subjects, address, every]);
  useEffect(() => {
    if (hint?.did !== undefined) setOne(didHex(hint.did));
  }, [hint?.n]);

  const move = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = [...(body.current?.querySelectorAll<HTMLButtonElement>("button.dd-id") ?? [])];
    const i = all.findIndex((b) => b === document.activeElement);
    const next = all[Math.max(0, Math.min(all.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };

  const answered = rows.filter((r) => r.h?.read.ok).length;
  const lastAt = Math.max(0, ...rows.map((r) => r.h?.at ?? 0));
  return (
    <>
      <p className="ex-line fl-head">
        <span>{title}</span>
        <span>{answered} read</span>
        <span className="ex-dim">0x22 only</span>
        <span className="ex-dim">{protectedModule ? "[X] protected: identification list only on a real car" : "[R] look only"}</span>
      </p>
      <p className="ex-line fl-tools">
        <Button size="xs" disabled={busy !== ""} onClick={readAll} aria-keyshortcuts="r">
          read list  r
        </Button>
        <label className="fl-find">
          <span className="ex-dim">id  d</span>
          <input
            ref={oneEl}
            className="lk-in lk-in-s"
            value={one}
            onChange={(e) => setOne(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && busy === "" && readOne()}
            placeholder="F190"
            maxLength={6}
            spellCheck={false}
            autoComplete="off"
            aria-label="Data identifier, four hex digits"
            aria-keyshortcuts="d"
          />
        </label>
        <Button size="xs" disabled={busy !== "" || one.trim() === ""} onClick={readOne}>
          read one
        </Button>
      </p>
      <p className={`ex-line dd-msg ${msg.tone === "dim" ? "ex-dim" : `t-${msg.tone}`}`} role="status">
        {msg.text || "\u00a0"}
      </p>
      <p className="ex-line fl-tools dd-probe">
        <span className="ex-dim">probe</span>
        <input className="lk-in lk-in-s" value={from} onChange={(e) => setFrom(e.target.value)} maxLength={6} spellCheck={false} aria-label="Probe from, four hex digits" />
        <span className="ex-dim">to</span>
        <input className="lk-in lk-in-s" value={to} onChange={(e) => setTo(e.target.value)} maxLength={6} spellCheck={false} aria-label="Probe to, four hex digits" />
        <Button size="xs" disabled={!policy.allowed || busy !== ""} onClick={() => void probe()} aria-keyshortcuts="p">
          probe  p
        </Button>
        <Button size="xs" disabled={busy === ""} onClick={stop} aria-keyshortcuts="x">
          stop  x
        </Button>
        <span className={policy.allowed ? "ex-dim" : "t-warn"}>
          {policy.allowed ? `at most ${PROBE.maxDids}, one every ${PROBE.minGapMs} ms, stops on busy, pending storms, silence, slowing replies` : policy.why}
        </span>
      </p>
      {ruleHidden > 0 && <p className="ex-line ex-dim">{ruleHidden} hidden by rules  F8 shows the list. Hidden rows are still read.</p>}
      <table className="ex-table dd-table" aria-label={`Data identifiers of ${title}`}>
        <thead>
          <tr>
            <th>ID</th>
            <th>Name</th>
            <th>Length</th>
            <th>Bytes</th>
            <th>Reading</th>
            <th>Source</th>
            <th>ms</th>
            <th>Age</th>
          </tr>
        </thead>
        <tbody ref={body} data-own-arrows onKeyDown={move}>
          {rows.map(({ did, h }) => {
            const r = h?.read;
            const std = STANDARD_DIDS.find((s) => s.did === did);
            const hex = r?.ok ? r.hex : "";
            const read = r?.ok ? decodeDid(did, hex, r.pack ?? known.get(did)) : undefined;
            // The diagnostic session is the one reading worded in both languages. With German hidden, only the English word.
            const dec = read && lang === "en" && did === 0xf186 ? { ...read, value: read.value.split("  ")[0] ?? "" } : read;
            const isOpen = open === did;
            const nm = dec ? nameCell(dec, lang) : std ? (lang === "orig" ? std.de : lang === "en" ? std.en : `${std.de}  ${std.en}`) : known.get(did)?.label ?? "unknown";
            return (
              <Fragment key={did}>
                <tr className={`dd-row${isOpen ? " is-open" : ""}`}>
                  <td>
                    <button type="button" className="dd-id ex-hex" aria-expanded={isOpen} disabled={!r?.ok} onClick={() => { setOpen(isOpen ? null : did); setPickByte(null); }}>
                      {isOpen ? "v" : ">"} {didHex(did)}
                    </button>
                  </td>
                  <td className={dec && dec.stage !== "none" ? undefined : "ex-dim"}>{nm}</td>
                  <td className="ex-hex">{r?.ok ? bytesOf(r.hex).length : "-"}</td>
                  <td className="ex-hex dd-hex" title={r?.ok ? r.hex : undefined}>
                    {!r ? <span className="ex-dim">not read</span> : r.ok ? short(r.hex) : r.kind === "nrc" ? <span className={`t-${readTone(r)}`}>NRC {hex2(r.nrc)} {r.name}</span> : r.kind === "timeout" ? <span className="t-warn">no answer</span> : <span className="ex-dim">skipped: {r.why}</span>}
                  </td>
                  <td className={dec?.status === "mismatch" ? "t-warn" : dec?.status === "ok" ? undefined : "ex-dim"}>
                    {!dec ? "-" : dec.status === "ok" ? dec.value : dec.status === "mismatch" ? "MISMATCH" : "unknown"}
                  </td>
                  <td className="ex-dim">{dec ? (dec.stage === "none" ? "-" : dec.stage) : "-"}</td>
                  <td className="ex-hex">{r && "ms" in r ? r.ms.toFixed(1) : "-"}</td>
                  <td className="ex-dim" title={h ? clock(h.at) : undefined}>{h ? ageWord(now - h.at) : "-"}</td>
                </tr>
                {isOpen && r?.ok && dec && (
                  <tr className="fl-open">
                    <td colSpan={8}>
                      <div className="dd-detail">
                        <p className="ex-line">
                          <span className="ex-dim">reply  62 {hex2(did >> 8)} {hex2(did & 0xff)}  then {bytesOf(r.hex).length} byte{bytesOf(r.hex).length === 1 ? "" : "s"}</span>
                        </p>
                        <Dump hex={r.hex} did={did} pick={pickByte} onPick={(i) => setPickByte(pickByte === i ? null : i)} />
                        <p className={`ex-line ${dec.status === "mismatch" ? "t-warn" : "ex-dim"}`}>{dec.note || (dec.status === "ok" ? `reading by ${dec.stage}, confidence ${dec.confidence}` : "")}</p>
                        <h2 className="fl-h2">views, display only</h2>
                        {views(r.hex).length === 0 ? (
                          <p className="ex-line ex-dim">no whole-number view for this length. A view is not a decode: the line above still says what is known.</p>
                        ) : (
                          views(r.hex).map((v) => (
                            <p key={v.id} className="ex-line ex-dim">
                              {v.text}
                            </p>
                          ))
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      <p className="ex-line ex-dim">
        unknown stays unknown: a reading shows only where a pack or the public identification list names the identifier and the bytes fit. Names are ours. Whether this module keeps to the public list is unverified until a capture says so.
      </p>
      <p className="ex-src">src pro:value-read  age {lastAt ? ageWord(now - lastAt) : "-"}  stop reasons: {Object.values(STOP_WORDS).slice(0, 4).join("; ")}</p>
    </>
  );
}
