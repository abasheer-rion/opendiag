// The coding view of one module (Codierung): a block as bytes and as bits, what a pack says about each byte, a diff against the
// live block, any saved copy or the pack default, a checksum self-test, and a draft. Read only. The draft lives in this
// component's memory and is never handed to the bridge: the bridge has no call that takes the bytes of a block.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type { ProApi, Status } from "../bridge.ts";
import { ROLE_WORD, bitCells, byteHex, bytesOf, checkBlock, checkWord, compareSource, diffBytes, didHex4, draftChanged, fieldValue, flipBit, gridRows, hexOf, parseByte, recompute, revertAll, revertByte, roleOf, selfTest, setByte, startDraft, writeReasons } from "./coding-rules.ts";
import type { BlockView, CodingViewReply, CompareId, Draft } from "./coding-rules.ts";
import { parseDid } from "./did-rules.ts";
import { clock } from "./log.ts";
import { ageWord } from "./strip.ts";

const DIFF_SHOWN = 24;

export function CodingPane({ api, address, title, status, now, vin }: { api: ProApi; address: number; title: string; status?: Status; now: number; vin: string }) {
  const [view, setView] = useState<CodingViewReply>();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [custom, setCustom] = useState<BlockView[]>([]);
  const [pickDid, setPickDid] = useState<number | null>(null);
  const [pickByte, setPickByte] = useState(0);
  const [cmp, setCmp] = useState<CompareId>("live");
  // The drafts: memory only, one per block, gone when the module or the car changes. Nothing below hands one to `api`.
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [note, setNote] = useState("");
  const [typed, setTyped] = useState("");
  const [one, setOne] = useState("");
  const grid = useRef<HTMLDivElement>(null);
  const valueEl = useRef<HTMLInputElement>(null);
  const oneEl = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    setBusy(true);
    setErr("");
    api.codingView({ target: address }).then(
      (r) => {
        setView(r);
        setPickDid((d) => d ?? r.blocks[0]?.did ?? null);
        setCmp((c) => (c === "live" && r.backups.length ? `backup:${(r.backups[r.backups.length - 1] as { id: string }).id}` : c));
      },
      (e: unknown) => setErr(e instanceof Error ? e.message : "read failed"),
    ).finally(() => setBusy(false));
  }, [api, address]);
  useEffect(() => {
    setView(undefined);
    setCustom([]);
    setPickDid(null);
    setPickByte(0);
    setDrafts({});
    setNote("");
    setCmp("live");
    load();
  }, [address, vin, load]);

  const blocks = useMemo<BlockView[]>(() => [...(view?.blocks ?? []), ...custom], [view, custom]);
  const block = blocks.find((b) => b.did === pickDid) ?? blocks[0];
  const live = useMemo(() => (block ? bytesOf(block.hex) : []), [block]);
  const draft = block ? drafts[block.did] : undefined;
  const shown = draft ? [...draft.bytes] : live;
  const src = block && view ? compareSource(cmp, block, view.backups) : undefined;
  const diff = src?.bytes ? diffBytes(shown, src.bytes) : [];
  const changed = draft ? draftChanged(draft) : [];
  const sum = block?.checksum;
  const check = sum && shown.length ? checkBlock(sum, shown) : undefined;
  const liveCheck = sum && live.length ? checkBlock(sum, live) : undefined;
  const tested = useMemo(() => (view ? selfTest(blocks, view.backups) : undefined), [view, blocks]);
  const sel = Math.min(pickByte, Math.max(0, shown.length - 1));
  const selRole = block ? roleOf(sel, block.field, sum) : "free";

  const edit = (f: (d: Draft) => { draft: Draft; note: string }) => {
    if (!block || !live.length) return;
    const d = drafts[block.did] ?? startDraft(block.did, live);
    const r = f(d);
    setNote(r.note);
    setDrafts((all) => ({ ...all, [block.did]: r.draft }));
  };
  const withDraft = (f: (d: Draft) => Draft) => edit((d) => ({ draft: f(d), note: "" }));

  const focusByte = (i: number) => {
    const n = Math.max(0, Math.min(shown.length - 1, i));
    setPickByte(n);
    grid.current?.querySelector<HTMLButtonElement>(`button[data-i="${n}"]`)?.focus();
  };
  const onGridKey = (e: KeyboardEvent) => {
    const k = e.key;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const to = k === "ArrowRight" ? sel + 1 : k === "ArrowLeft" ? sel - 1 : k === "ArrowDown" ? sel + 16 : k === "ArrowUp" ? sel - 16 : k === "Home" ? 0 : k === "End" ? shown.length - 1 : undefined;
    if (to !== undefined) {
      e.preventDefault();
      focusByte(to);
    } else if (/^[0-7]$/.test(k)) {
      e.preventDefault();
      edit((d) => flipBit(d, sel, Number(k), sum));
    } else if (k === "Enter") {
      e.preventDefault();
      valueEl.current?.focus();
    } else if (k === "Backspace" || k === "Delete") {
      e.preventDefault();
      withDraft((d) => revertByte(d, sel));
    }
  };

  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.key === "n" && !busy) load();
      else if (e.key === "d") oneEl.current?.focus();
      else if (e.key === "v" && block && drafts[block.did]) setDrafts((all) => ({ ...all, [block.did]: revertAll(all[block.did] as Draft) }));
      else if (e.key === "c" && block && sum) edit((d) => ({ draft: recompute(d, sum), note: "" }));
      else if ((e.key === "[" || e.key === "]") && view) {
        const ids: CompareId[] = ["none", "live", "default", ...view.backups.map((b) => `backup:${b.id}` as const)];
        const at = ids.indexOf(cmp);
        setCmp(ids[(at + (e.key === "]" ? 1 : -1) + ids.length) % ids.length] as CompareId);
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  });

  const readOne = async () => {
    const d = parseDid(one);
    if (d === undefined) return setNote("four hex digits, e.g. 5000");
    if (blocks.some((b) => b.did === d)) {
      setPickDid(d);
      return setOne("");
    }
    setBusy(true);
    try {
      const r = await api.valueRead({ target: address, dids: [d] });
      const x = r.reads[0];
      if (x?.ok) {
        const b: BlockView = { featureId: "", did: d, length: bytesOf(x.hex).length, label: "read by hand", module: address, confidence: "none", simulatorOnly: false, hex: x.hex, defaultRaw: null, fieldRaw: null, hasEntry: false };
        setCustom((c) => [...c, b]);
        setPickDid(d);
        setPickByte(0);
        setOne("");
        setNote("");
      } else setNote(x ? (x.kind === "nrc" ? `${didHex4(d)}: refused, NRC ${byteHex(x.nrc)} ${x.name}` : x.kind === "timeout" ? `${didHex4(d)}: no answer` : `${didHex4(d)}: skipped, ${x.why}`) : "nothing came back");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "read failed");
    } finally {
      setBusy(false);
    }
  };

  const reasons = writeReasons({
    stage: status?.stage,
    ...(status ? { safeMode: { state: status.safeMode.state, label: status.safeMode.label, line: status.safeMode.line } } : {}),
    realCarMode: status?.realCarMode ?? false,
    stageMessage: status?.stageMessage ?? "",
    ...(status ? { carLock: status.carLock } : {}),
    protectedModule: view?.protectedModule ?? false,
    protectedWhy: view?.protectedWhy ?? "",
    hasEntry: block?.hasEntry ?? false,
    proven: tested?.proven ?? false,
    realPassed: tested?.realPassed ?? 0,
  });

  if (err) return <p className="ex-line t-alert">FAIL  {err}</p>;
  if (!view) return <p className="ex-line ex-dim">WAIT  reading the coding blocks</p>;

  const fv = block?.field && shown.length ? fieldValue(shown, block.field) : undefined;
  const fl = block?.field && live.length ? fieldValue(live, block.field) : undefined;
  const word = (raw: number | undefined) => (raw === undefined ? "-" : `${raw}  ${block?.field?.values.find((v) => v.raw === raw)?.label ?? "no name for this value"}`);

  return (
    <div className="cd">
      <p className="ex-line fl-head">
        <span>{title}</span>
        <span>{view.blocks.length} named block{view.blocks.length === 1 ? "" : "s"}</span>
        <span>{view.backups.length} saved cop{view.backups.length === 1 ? "y" : "ies"}</span>
        <span className="ex-dim">{view.protectedModule ? "[X] protected" : "[W] stored option, only through a job"}  this view only looks</span>
      </p>
      <p className="ex-line fl-tools">
        <button type="button" className="lk-btn" disabled={busy} onClick={load} aria-keyshortcuts="n">
          read again  n
        </button>
        <label className="fl-find">
          <span className="ex-dim">block  d</span>
          <input ref={oneEl} className="lk-in lk-in-s" value={one} onChange={(e) => setOne(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !busy && void readOne()} placeholder="5000" maxLength={6} spellCheck={false} autoComplete="off" aria-label="Block identifier, four hex digits" aria-keyshortcuts="d" />
        </label>
        <button type="button" className="lk-btn" disabled={busy || one.trim() === ""} onClick={() => void readOne()}>
          read block
        </button>
        <span className="ex-dim">{view.badFiles ? `${view.badFiles} damaged file${view.badFiles === 1 ? "" : "s"} in the vault were skipped` : ""}</span>
      </p>
      {blocks.length === 0 ? (
        <p className="ex-line ex-dim">no coding block is named for this module. Type a block identifier above to look at it as bytes. Unknown stays unknown.</p>
      ) : (
        <>
          <p className="ex-line cd-blocks" role="tablist" aria-label="Blocks">
            {blocks.map((b) => (
              <button key={b.did} type="button" role="tab" aria-selected={b.did === block?.did} className={`lk-btn cd-blk${b.did === block?.did ? " is-on" : ""}`} onClick={() => { setPickDid(b.did); setPickByte(0); setNote(""); }}>
                {didHex4(b.did)}  {b.label}  {b.length || bytesOf(b.hex).length}B{drafts[b.did] && draftChanged(drafts[b.did] as Draft).length ? "  draft" : ""}
              </button>
            ))}
          </p>
          {block && (
            <>
              <p className="ex-line cd-meta">
                <span className="ex-dim">source</span> {block.hasEntry ? `pack, ${block.confidence}${block.simulatorOnly ? ", simulator layout" : ", unverified layout"}` : "read by hand: no pack entry, every byte unknown"}
                <span className="ex-dim">  age {ageWord(now - view.at)} {clock(view.at)}</span>
              </p>
              {block.error && <p className="ex-line t-warn">{block.error}</p>}
              <p className="ex-line cd-cmp" role="group" aria-label="Compare with">
                <span className="ex-dim">compare  [ ]</span>
                {(["none", "live", "default"] as const).map((id) => (
                  <button key={id} type="button" className={`lk-btn cd-c${cmp === id ? " is-on" : ""}`} aria-pressed={cmp === id} onClick={() => setCmp(id)}>
                    {id === "default" ? "pack default" : id}
                  </button>
                ))}
                {view.backups.map((b) => (
                  <button key={b.id} type="button" className={`lk-btn cd-c${cmp === `backup:${b.id}` ? " is-on" : ""}`} aria-pressed={cmp === `backup:${b.id}`} onClick={() => setCmp(`backup:${b.id}`)} title={`${b.label}  ${b.created}`}>
                    #{b.seq}{b.vinMatch ? "" : " other car"}{b.real ? " real" : ""}
                  </button>
                ))}
              </p>
              {src?.note && <p className="ex-line ex-dim">{src.note}</p>}

              {shown.length === 0 ? (
                <p className="ex-line ex-dim">no bytes: the module did not give this block.</p>
              ) : (
                <div ref={grid} className="cd-grid" data-own-arrows role="grid" aria-label={`Block ${didHex4(block.did)} as bytes`} onKeyDown={onGridKey}>
                  {gridRows(shown).map((r) => (
                    <p key={r.offset} className="ex-line cd-row">
                      <span className="ex-dim">{r.offset}</span>
                      <span className="cd-bytes">
                        {r.cells.map((c) => {
                          const d = diff.some((x) => x.offset === c.i);
                          return (
                            <button key={c.i} type="button" data-i={c.i} tabIndex={c.i === sel ? 0 : -1} className={`cd-b ex-hex r-${roleOf(c.i, block.field, sum)}${c.i === sel ? " is-on" : ""}${d ? " is-diff" : ""}${changed.includes(c.i) ? " is-draft" : ""}`} onClick={() => setPickByte(c.i)} onFocus={() => setPickByte(c.i)} aria-label={`byte ${c.i}, ${c.hex}, ${ROLE_WORD[roleOf(c.i, block.field, sum)]}${d ? ", differs" : ""}`}>
                              {c.hex}
                            </button>
                          );
                        })}
                      </span>
                      <span className="ex-dim">{r.ascii}</span>
                    </p>
                  ))}
                </div>
              )}

              {shown.length > 0 && (
                <>
                  <p className="ex-line cd-sel">
                    <span className="ex-dim">byte {sel}</span> <span className="ex-hex">{byteHex(shown[sel] as number)}</span> <span className="ex-dim">{ROLE_WORD[selRole]}</span>
                    {src?.bytes && src.bytes[sel] !== undefined && src.bytes[sel] !== shown[sel] ? <span className="t-warn">  {src.label} has {byteHex(src.bytes[sel] as number)}</span> : null}
                  </p>
                  <p className="ex-line cd-bits" aria-label={`Bits of byte ${sel}, high first`}>
                    {bitCells(sel, shown[sel] as number, block.field).map((c) => (
                      <button key={c.bit} type="button" className={`cd-cell${c.set ? " is-set" : ""}${c.named ? " is-named" : ""}`} title={`${c.name}. Press ${c.bit} to flip it in the draft`} onClick={() => edit((d) => flipBit(d, sel, c.bit, sum))} aria-pressed={c.set} aria-label={`${c.name}, ${c.set ? "1" : "0"}`}>
                        <i>{c.bit}</i>
                        {c.set ? "1" : "0"}
                      </button>
                    ))}
                    <input ref={valueEl} className="lk-in lk-in-s cd-val" value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { const v = parseByte(typed); if (v === undefined) setNote("one or two hex digits"); else { edit((d) => setByte(d, sel, v, sum)); setTyped(""); grid.current?.querySelector<HTMLButtonElement>(`button[data-i="${sel}"]`)?.focus(); } } else if (e.key === "Escape") { setTyped(""); e.currentTarget.blur(); } }} placeholder="hex" maxLength={4} spellCheck={false} autoComplete="off" aria-label="Value of this byte in the draft, hex. Enter keeps it in the draft" />
                  </p>
                  <p className="ex-line ex-dim cd-names">
                    {bitCells(sel, shown[sel] as number, block.field).filter((c) => c.named).length ? bitCells(sel, shown[sel] as number, block.field).filter((c) => c.named).map((c) => c.name).join("  ") : "no pack names a bit of this byte: every bit is unknown"}
                  </p>
                  {block.field && (
                    <p className="ex-line cd-set">
                      <span className="ex-dim">setting</span> {block.field.label}  <span className="ex-hex">{word(fv)}</span>
                      {draft && fl !== fv ? <span className="t-warn">  live {word(fl)}</span> : null}
                      {block.defaultRaw !== null ? <span className="ex-dim">  pack default {word(block.defaultRaw)}</span> : null}
                    </p>
                  )}
                  {sum && check && (
                    <p className={`ex-line cd-sum t-${check.ok ? "ok" : "alert"}`}>
                      <span className="ex-dim">checksum {sum.kind === "crc16_ccitt_false" ? "crc16" : "sum8"}, bytes {sum.from} to {sum.to}, stored at {sum.at}</span>  {checkWord(check, sum)}
                      {draft && liveCheck && liveCheck.ok !== check.ok ? <span className="ex-dim">  live {liveCheck.ok ? "OK" : "FAIL"}</span> : null}
                      {draft && !check.ok ? <span className="ex-dim">  c puts the computed value in the draft</span> : null}
                    </p>
                  )}
                  {note && <p className="ex-line t-warn" role="status">{note}</p>}

                  <h2 className="fl-h2">{src && src.bytes ? `diff against ${src.label}` : "diff"}  {src?.bytes ? `${diff.length} byte${diff.length === 1 ? "" : "s"}` : ""}</h2>
                  {!src?.bytes ? (
                    <p className="ex-line ex-dim">choose a source above. Nothing to compare yet.</p>
                  ) : diff.length === 0 ? (
                    <p className="ex-line ex-dim">no byte differs{shown.length === src.bytes.length ? "" : " (lengths differ)"}.</p>
                  ) : (
                    <>
                      {diff.slice(0, DIFF_SHOWN).map((d) => (
                        <p key={d.offset} className="ex-line cd-diff">
                          <span className="ex-hex">{d.offset}</span>
                          <span className="ex-hex">{d.a === undefined ? "--" : byteHex(d.a)} to {d.b === undefined ? "--" : byteHex(d.b)}</span>
                          <span className="ex-dim">{ROLE_WORD[roleOf(d.offset, block.field, sum)]}{d.bits.length ? `  bits ${d.bits.join(" ")}` : ""}</span>
                        </p>
                      ))}
                      {diff.length > DIFF_SHOWN && <p className="ex-line ex-dim">+{diff.length - DIFF_SHOWN} more</p>}
                    </>
                  )}
                </>
              )}

              <h2 className="fl-h2">draft  memory only</h2>
              <p className="ex-line cd-draft">
                {draft && changed.length ? (
                  <>
                    <span className="t-warn">{changed.length} byte{changed.length === 1 ? "" : "s"} moved: {changed.slice(0, 8).map((i) => `${i} ${byteHex(draft.base[i] as number)} to ${byteHex(draft.bytes[i] as number)}`).join(", ")}{changed.length > 8 ? ", ..." : ""}</span>
                    <button type="button" className="lk-btn" onClick={() => withDraft(revertAll)} aria-keyshortcuts="v">
                      revert  v
                    </button>
                  </>
                ) : (
                  <span className="ex-dim">no draft. Press 0 to 7 on a byte to flip a bit, or type a value and Enter. Nothing leaves this window.</span>
                )}
              </p>
              <ul className="cd-reasons" aria-label="Why a draft cannot be written">
                {reasons.map((r) => (
                  <li key={r.id} className={r.id === "build" ? "ex-dim" : "t-warn"}>
                    <span className="ex-hex">[X]</span> {r.text}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      {tested && (
        <>
          <h2 className="fl-h2">checksum self-test</h2>
          <p className={`ex-line ${tested.vectorsOk ? "t-ok" : "t-alert"}`}>{tested.vectorsOk ? "OK" : "FAIL"}  {tested.vectors.length} known answers  {tested.vectors.map((v) => `${v.ok ? "ok" : "BAD"} ${v.name}`).join("; ")}</p>
          <p className={`ex-line ${tested.realFailed ? "t-alert" : tested.proven ? "t-ok" : "t-warn"}`}>{tested.line}</p>
          {tested.blocks.slice(0, 12).map((t, i) => (
            <p key={`${t.where}-${i}`} className="ex-line cd-test">
              <span className="ex-dim">{t.where}{t.real ? "  real" : ""}</span>
              <span className={t.check.ok ? "t-ok" : "t-alert"}>{checkWord(t.check, t.def)}</span>
            </p>
          ))}
          <p className="ex-line ex-dim">seven real-car blocks is our proposal and waits for the owner's answer. A block from the simulator never counts as real.</p>
        </>
      )}
      <p className="ex-src">src pro:coding-view, pro:vault  hex {block ? hexOf(shown.slice(0, 4)) : ""}{shown.length > 4 ? " ..." : ""}</p>
    </div>
  );
}
