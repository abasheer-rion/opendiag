// The bare fault table (Fehlerspeicher) of one module: hex first, the status byte as eight cells, the module's own reply as
// it came. Look only: it reads the list and two extra records per code, and offers no way to clear anything.
import { hidesFault } from "./rules-rules.ts";
import { Button } from "@opendiag/ui";
import type { Rule, Subjects } from "./rules-rules.ts";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { FaultRecordReply, ModuleFaultsReply, ProApi } from "../bridge.ts";
import { STATUS_BITS, emptyBook, faultView, filterFaults, noteRead, rawReplyLines, stateWord, statusBin, textCell } from "./fault-rules.ts";
import type { FaultView, SeenBook } from "./fault-rules.ts";
import { clock } from "./log.ts";
import type { Lang } from "./model.ts";
import { ageWord } from "./strip.ts";

/** What this window has seen of each module's list, kept across tabs for as long as the window is open. */
const books = new Map<string, SeenBook>();

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");
const pick = (lang: Lang, en: string, de: string): string => (lang === "orig" ? de : lang === "en" ? en : `${en}  ${de}`);
/** A column head: one word, so the table stays narrow. Both languages shows English, the toggle shows German. */
const hd = (lang: Lang, en: string, de: string): string => (lang === "orig" ? de : en);

function Cells({ v, lang }: { v: FaultView; lang: Lang }) {
  return (
    <span className="fl-bits" role="img" aria-label={`status ${v.statusHex}, ${statusBin(parseInt(v.statusHex, 16))}`}>
      {v.cells.map((c) => (
        <i key={c.bit} className={`fl-bit${c.set ? ` is-set t-${c.tone}` : ""}`} title={`bit ${c.bit}  ${lang === "orig" ? c.de : c.en}  ${c.set ? "set" : "clear"}`}>
          {c.set ? "1" : "0"}
        </i>
      ))}
    </span>
  );
}

function Detail({ api, address, v, lang, seenLine }: { api: ProApi; address: number; v: FaultView; lang: Lang; seenLine: string }) {
  const [rec, setRec] = useState<FaultRecordReply>();
  const [err, setErr] = useState("");
  const code = v.hex.replace(/\s/g, "");
  const canAsk = /^[0-9A-F]{6}$/.test(code) && v.state.id !== "PERMANENT";
  useEffect(() => {
    if (!canAsk) return undefined;
    let live = true;
    setRec(undefined);
    setErr("");
    api.faultRecord({ target: address, code }).then(
      (r) => live && setRec(r),
      (e: unknown) => live && setErr(e instanceof Error ? e.message : "read failed"),
    );
    return () => {
      live = false;
    };
  }, [api, address, code, canAsk]);
  const byte = parseInt(v.statusHex, 16);
  return (
    <div className="fl-detail">
      <div className="fl-bitlist" aria-label="Status bits">
        <p className="ex-line ex-dim">
          status {v.statusHex}  {statusBin(byte)}
        </p>
        {[...STATUS_BITS].reverse().map((b) => {
          const set = (byte & b.mask) !== 0;
          return (
            <p key={b.bit} className={`ex-line fl-bl${set ? ` t-${b.bit === 0 ? "alert" : "warn"}` : " ex-dim"}`}>
              <span className="ex-hex">bit {b.bit}  {hex2(b.mask)}</span> <span>{set ? "1" : "0"}</span> <span>{b.tag}</span> <span>{pick(lang, b.en, b.de)}</span>
              {b.notRun && set ? <span className="t-warn">  not a pass</span> : null}
            </p>
          );
        })}
      </div>
      <div className="fl-ctx">
        <p className="ex-line ex-dim">{seenLine}</p>
        {!canAsk ? (
          <p className="ex-line ex-dim">no records: this entry is from the emissions list, not the module's own list</p>
        ) : err ? (
          <p className="ex-line t-alert">FAIL  {err}</p>
        ) : !rec ? (
          <p className="ex-line ex-dim">WAIT  reading the records</p>
        ) : (
          <>
            <p className="ex-line">
              <span className="ex-dim">snapshot  19 04  </span>
              <span className="ex-hex">{rec.snapshotHex ? rec.snapshotHex.match(/../g)?.join(" ") : "none"}</span>
            </p>
            <p className="ex-line">
              <span className="ex-dim">extended  19 06  </span>
              <span className="ex-hex">{rec.extendedHex ? rec.extendedHex.match(/../g)?.join(" ") : "none"}</span>
            </p>
            <p className="ex-line ex-dim">bytes as the module sent them. The layout is the module's own and is not decoded here.</p>
          </>
        )}
      </div>
    </div>
  );
}

export function FaultPane({ api, address, title, lang, now, resetKey, vin, rules = [], subjects, hint, onInvestigate }: { onInvestigate?: () => void; api: ProApi; address: number; title: string; lang: Lang; now: number; resetKey: number; vin: string; rules?: readonly Rule[]; subjects?: Subjects; hint?: { code?: string; n: number } }) {
  const [reply, setReply] = useState<ModuleFaultsReply>();
  const [err, setErr] = useState("");
  const [at, setAt] = useState(0);
  const [text, setText] = useState("");
  const [onlyActive, setOnlyActive] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [book, setBook] = useState<SeenBook>(emptyBook);
  const bookKey = `${vin}|${address}`;
  const filterEl = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTableSectionElement>(null);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    setReply(undefined);
    setErr("");
    api.faults({ target: address }).then(
      (x) => {
        if (!live) return;
        setReply(x);
        const t = Date.now();
        setAt(t);
        if (x.answered) {
          const next = noteRead(books.get(bookKey) ?? emptyBook(), x.faults.map((f) => faultView(address, f).key), t);
          books.set(bookKey, next);
          setBook(next);
        } else setBook(books.get(bookKey) ?? emptyBook());
      },
      (e: unknown) => live && setErr(e instanceof Error ? e.message : "read failed"),
    );
    return () => {
      live = false;
    };
    // Reads again when the car or the module changes, or when asked. Not on every status tick.
  }, [api, address, resetKey, tick, bookKey]);

  // r reads again, f goes to the filter, a toggles active only. Not while a field has the keyboard.
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      if (e.key === "r") reload();
      else if (e.key === "f") filterEl.current?.focus();
      else if (e.key === "a") setOnlyActive((x) => !x);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [reload]);

  const every = useMemo(() => (reply?.answered ? reply.faults.map((f) => faultView(address, f)) : []), [reply, address]);
  // A hide rule leaves a code out of this table only, and never an emissions one. The line below counts what it left out.
  const views = useMemo(() => every.filter((v) => !hidesFault(rules, address, v.hex, v.emissions)), [every, rules, address]);
  const ruleHidden = every.length - views.length;
  useEffect(() => {
    subjects?.noteFaults(address, every.map((v) => v.hex));
  }, [subjects, address, every]);
  useEffect(() => {
    if (hint?.code) setText(hint.code);
  }, [hint?.n]);
  const f = useMemo(() => filterFaults(views, { text, onlyActive }), [views, text, onlyActive]);
  const away = Object.entries(book.codes).filter(([, s]) => s.away);

  const move = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const all = [...(body.current?.querySelectorAll<HTMLButtonElement>("button.fl-code") ?? [])];
    const i = all.findIndex((b) => b === document.activeElement);
    const next = all[Math.max(0, Math.min(all.length - 1, i + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };

  if (err) return <p className="ex-line t-alert">FAIL  {err}</p>;
  if (!reply) return <p className="ex-line ex-dim">WAIT  reading 0x{hex2(address)}</p>;
  if (!reply.answered) return <p className="ex-line t-alert">FAIL  no answer from {title}. That is not the same as no faults.</p>;

  const active = views.filter((v) => v.state.id === "ACTIVE").length;
  const emis = views.filter((v) => v.emissions).length;
  return (
    <>
      <p className="ex-line fl-head">
        <span>{title}</span>
        <span>{views.length} code{views.length === 1 ? "" : "s"}</span>
        <span className={active ? "t-alert" : undefined}>{active} active</span>
        <span>{emis} emissions</span>
        <span className="ex-dim">avail {reply.availability === undefined ? "-" : hex2(reply.availability)}</span>
      </p>
      <p className="ex-line fl-tools">
        <label className="fl-find">
          <span className="ex-dim">Filter  (f)</span>
          <input ref={filterEl} className="lk-in" value={text} onChange={(e) => setText(e.target.value)} placeholder="9C4A  P0420  active" spellCheck={false} autoComplete="off" aria-keyshortcuts="f" />
        </label>
        <label className="fl-chk">
          <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} aria-keyshortcuts="a" />
          <span>{pick(lang, "active only", "nur aktive")}  a</span>
        </label>
        <Button size="xs" onClick={reload} aria-keyshortcuts="r">
          read again  r
        </Button>
        {lang !== "en" && <span className="ex-dim">{pick(lang, "language L", "Sprache L")}</span>}
      </p>
      {onInvestigate && (
        <p className="ex-line">
          <Button size="xs" onClick={onInvestigate}>airbag investigation</Button>{" "}
          <span className="ex-dim">airbag rows are never hidden, never skipped and never cleared here</span>
        </p>
      )}
      {ruleHidden > 0 && <p className="ex-line ex-dim">{ruleHidden} hidden by rules  F8 shows the list. Hidden codes are still read.</p>}
      {(f.hidden > 0 || f.pinned > 0) && (
        <p className="ex-line ex-dim">
          {f.hidden} hidden by the filter{f.pinned > 0 ? `  ${f.pinned} emissions or airbag row${f.pinned === 1 ? "" : "s"} kept: a filter never hides those` : ""}
        </p>
      )}
      {every.length === 0 ? (
        <p className="ex-line ex-dim">none stored  (a module that never ran its tests also shows none: this is not a pass)</p>
      ) : (
        <table className="ex-table fl-table" aria-label={`Faults of ${title}`}>
          <thead>
            <tr>
              <th>{hd(lang, "Code", "Code")}</th>
              <th>SAE</th>
              <th title="status byte, hex">Byte</th>
              <th title="bit 7 to bit 0">76543210</th>
              <th>{hd(lang, "State", "Status")}</th>
              <th>Seen</th>
              <th>{hd(lang, "Description", "Text")}</th>
            </tr>
          </thead>
          <tbody ref={body} data-own-arrows onKeyDown={move}>
            {f.shown.map((v) => {
              const s = book.codes[v.key];
              const seenLine = s ? `first seen here ${clock(s.first)}  last ${clock(s.last)}  in ${s.reads} of ${book.reads} reads${s.back ? `  came back ${s.back}x` : ""}  (this window's clock, not the car's)` : "not seen before this read";
              const t = textCell(v, lang);
              const isOpen = open === v.key;
              return (
                <Fragment key={v.key}>
                  <tr className={`fl-row fl-${v.state.id.toLowerCase()}${isOpen ? " is-open" : ""}`}>
                    <td>
                      <button type="button" className="fl-code ex-hex" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : v.key)}>
                        {isOpen ? "v" : ">"} {v.hex}
                      </button>
                    </td>
                    <td className="ex-hex" title={v.letter ? "SAE code of an emissions module" : "no letter: this module's numbering is its own"}>{v.letter || "-"}</td>
                    <td className="ex-hex">{v.statusHex}</td>
                    <td><Cells v={v} lang={lang} /></td>
                    <td className={`t-${v.state.tone}`}>
                      {stateWord(v.state.id, lang)}
                      {v.emissions ? <span className="fl-emis" title="emissions code: a filter cannot hide it"> E</span> : null}
                    </td>
                    <td className="ex-dim" title={seenLine}>{s ? `${s.reads}x${s.back ? ` +${s.back}` : ""}` : "-"}</td>
                    <td className={t.known ? undefined : "ex-dim"}>{t.text}</td>
                  </tr>
                  {isOpen && (
                    <tr className="fl-open">
                      <td colSpan={7}>
                        <Detail api={api} address={address} v={v} lang={lang} seenLine={seenLine} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
      {away.length > 0 && (
        <p className="ex-line ex-dim">
          left the list since an earlier read in this window: {away.map(([k]) => k.split(":")[1]?.match(/../g)?.join(" ") ?? k).join(", ")}. Gone from the list is not the same as repaired: a cleared code comes back if its cause is still there.
        </p>
      )}
      <h2 className="fl-h2">raw reply  19 02 FF</h2>
      <pre className="fl-raw ex-hex" aria-label="Raw reply">
        {rawReplyLines(reply.rawHex ?? "").join("\n") || "none"}
      </pre>
      <p className="ex-src">
        Read from the car {at ? ageWord(now - at) : "just now"}. Status bits per ISO 14229, wording ours.{lang === "en" ? "" : " No German fault text is held: German shows the status words only."}
      </p>
    </>
  );
}
