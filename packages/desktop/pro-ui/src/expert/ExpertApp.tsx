// The Expert window: status strip on top, tree on the left, tabs and a pane in the middle, an inspector on the right,
// the frame log along the bottom. Look only. It reads through the Pro bridge and starts nothing.
import type { ReactNode } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, toast } from "@opendiag/ui";
import type { LogEntry, LogReply, ProApi, Status, Vehicle } from "../bridge.ts";
import { isStopKey, safeModeStrip, STOP_KEYS } from "../safe-mode.ts";
import { ignoreTarget, HELP_KEYS, mapKey } from "./keys.ts";
import { FKEYS, paneHints } from "./palette-rules.ts";
import type { RulesState } from "./hooks.ts";
import { useFrameLog, useNow } from "./hooks.ts";
import { chainLine, clock, DIR, rowTone, targetHex } from "./log.ts";
import { findNode, label, RISK_WORD, tabTitle, visibleRows } from "./model.ts";
import type { TNode } from "./model.ts";
import { Pane } from "./panes.tsx";
import type { ScanState } from "./scan-pane.tsx";
import { chosenModule, filterOf, paletteList } from "./state.ts";
import type { Action, ExState } from "./state.ts";
import { stripFields } from "./strip.ts";
import { ModeSwitch, switchOff } from "./mode-switch.tsx";
import "./expert.css";

export interface ExpertProps {
  api: ProApi;
  status?: Status;
  vehicle?: Vehicle;
  statusAt: number;
  vehicleAt: number;
  error?: string;
  tree: TNode[];
  state: ExState;
  dispatch: (a: Action) => void;
  onSimple: (route?: string) => void;
  onChanged: () => void;
  /** Anything that must stay on screen in both modes, such as a stopped put-back. Drawn above the panes. */
  notices?: ReactNode;
  scan: ScanState;
  /** A connection was made or changed from the Link screen. */
  onConnected: () => void;
  rules: RulesState;
}

/** Writing off, from the strip. The same call as the Simple strip's button. */
function SafeSeg({ api, status, statusAt, onChanged }: { api: ProApi; status?: Status; statusAt: number; onChanged: () => void }) {
  const now = useNow(250);
  const [stopping, setStopping] = useState(false);
  const armed = status?.safeMode.state === "armed";
  useEffect(() => {
    if (!armed) setStopping(false);
  }, [armed]);
  const v = safeModeStrip(status?.safeMode, statusAt, now, stopping);
  const stop = useCallback(async () => {
    setStopping(true);
    try {
      toast((await api.disarm()).message);
      onChanged();
    } catch (e) {
      setStopping(false);
      toast(e instanceof Error ? e.message : "Could not stop writing.");
    }
  }, [api, onChanged]);
  useEffect(() => {
    if (!armed) return undefined;
    const on = (e: KeyboardEvent) => {
      if (isStopKey(e)) {
        e.preventDefault();
        void stop();
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [armed, stop]);
  return (
    <div className={`ex-safe t-${v.tone}`} role="status" aria-live="polite" title={v.line}>
      <Icon name={v.icon} size={14} />
      <span className="ex-safe-label">{v.label}</span>
      {v.button ? (
        <button type="button" className="ex-stop" disabled={v.button.disabled} aria-keyshortcuts={STOP_KEYS} title={`Stop writing now (${STOP_KEYS})`} onClick={() => void stop()}>
          <Icon name="stop" size={12} />
          {v.button.label}
        </button>
      ) : null}
    </div>
  );
}

function LogRow({ e }: { e: LogEntry }) {
  return (
    <li className={`ex-lr d-${e.dir} t-${rowTone(e)}`}>
      <span className="c-t">{clock(e.t)}</span>
      <span className="c-d">{DIR[e.dir]}</span>
      <span className="c-a">{targetHex(e.target)}</span>
      <span className="c-h">{e.hex}</span>
      <span className="c-m">{e.ms === null ? "" : `${e.ms}ms`}</span>
      <span className="c-x">
        {e.changes ? "[W] " : ""}
        {e.decode}
      </span>
    </li>
  );
}

function LogPane({ entries, meta, error, open, onToggle }: { entries: LogEntry[]; meta: LogReply | undefined; error: string; open: boolean; onToggle: () => void }) {
  const box = useRef<HTMLUListElement>(null);
  const pinned = useRef(true);
  // Follow the newest frame unless the owner scrolled up to read.
  useLayoutEffect(() => {
    const el = box.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [entries, open]);
  return (
    <section className={`ex-log${open ? "" : " is-closed"}`} aria-label="Frame log">
      <header className="ex-log-h">
        <button type="button" className="ex-link" onClick={onToggle} aria-expanded={open}>
          <Icon name={open ? "chevronDown" : "chevronRight"} size={12} /> log  F7
        </button>
        <span className={meta ? (meta.chainOk ? "t-ok" : "t-alert") : "ex-dim"}>{error ? `FAIL  ${error}` : meta ? chainLine(meta) : "WAIT"}</span>
      </header>
      {open && (
        <ul
          ref={box}
          className="ex-log-b"
          tabIndex={0}
          aria-label="Frames, newest last"
          onScroll={(ev) => {
            const el = ev.currentTarget;
            pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
        >
          {entries.length === 0 && <li className="ex-lr ex-dim">no frames yet  F3 to scan</li>}
          {entries.map((e) => (
            <LogRow key={e.seq} e={e} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function ExpertApp({ api, status, vehicle, statusAt, vehicleAt, error, tree, state, dispatch, onSimple, onChanged, notices, scan, onConnected, rules }: ExpertProps) {
  const now = useNow(2000);
  const log = useFrameLog(api, true);
  const rows = visibleRows(tree, state.open, filterOf(state));
  const treeEl = useRef<HTMLDivElement>(null);

  // One listener for the whole window. Keys that belong to a dialog or a field are left alone.
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target instanceof HTMLElement ? e.target : null;
      if (t && ignoreTarget({ tag: t.tagName, editable: t.isContentEditable, inDialog: t.closest?.('[role="dialog"]') != null || document.querySelector('[role="dialog"][aria-modal="true"]') != null, ownsArrows: t.closest?.("[data-own-arrows]") != null }, e.key)) return;
      const a = mapKey(e, state.input);
      // While a prompt or the palette is open every key belongs to it. The panes have their own single-letter keys (r, d, f, c);
      // this listener runs first and keeps them from also firing on a letter that is being typed into the prompt.
      if (state.input.kind !== "none" && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopImmediatePropagation();
      if (!a) return;
      e.preventDefault();
      dispatch(a);
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [dispatch, state.input]);

  // What the reducer cannot do itself. A route in Simple, or a new hide rule. Done once, then cleared.
  const effect = state.effect;
  useEffect(() => {
    if (!effect) return;
    if (effect.t === "simple") onSimple(effect.route);
    else void rules.add(effect.rule).then((m) => toast(m));
    dispatch({ t: "effectDone" });
  }, [effect, onSimple, rules, dispatch]);

  useEffect(() => {
    treeEl.current?.querySelector(`[data-id="${CSS.escape(state.sel)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [state.sel]);

  const node = findNode(tree, state.sel);
  const activeId = state.active >= 0 ? state.tabs[state.active] : undefined;
  const fields = stripFields(status, vehicle, Boolean(error));
  const prompt =
    state.input.kind === "palette" ? `: ${state.input.buf}_` : state.input.kind === "goto" ? `g ${state.input.buf}_` : state.input.kind === "filter" ? `/ ${state.input.buf}_` : state.msg || (state.filter ? `/ ${state.filter}  Esc clears` : "g jump  / filter  ? keys");

  const hasModule = chosenModule(state, tree) !== undefined;
  const pal = state.input.kind === "palette" ? { buf: state.input.buf, sel: state.input.sel, list: paletteList(state, tree, state.input.buf) } : undefined;
  const footerKey = (k: string): number => Number(k.slice(1));

  return (
    <div className="ex" data-mode="expert">
      <header className="ex-top">
        <span className="ex-brand">OpenDiag Pro</span>
        <ModeSwitch mode="expert" onChange={(m) => m === "simple" && onSimple()} off={switchOff(status?.job)} />
        <SafeSeg api={api} {...(status ? { status } : {})} statusAt={statusAt} onChanged={onChanged} />
        <button type="button" className="ex-link ex-help" onClick={() => dispatch({ t: "help" })} aria-keyshortcuts="?">
          ? keys
        </button>
      </header>
      <div className="ex-strip" role="status" aria-label="Car and link status">
        {fields.map((f) => (
          <span key={f.key} className={`ex-f t-${f.tone}`}>
            <i>{f.label}</i> <b>{f.value}</b>
          </span>
        ))}
      </div>

      <div className="ex-notices">{notices}</div>

      <div className="ex-main">
        <nav className="ex-tree" aria-label="Tree">
          <div ref={treeEl} className="ex-tree-b" role="tree" tabIndex={0} aria-activedescendant={`ex-n-${state.sel}`}>
            {rows.map((r) => (
              <div
                key={r.node.id}
                id={`ex-n-${r.node.id}`}
                data-id={r.node.id}
                role="treeitem"
                aria-level={r.depth + 1}
                aria-selected={r.node.id === state.sel}
                {...(r.hasChildren ? { "aria-expanded": r.open } : {})}
                className={`ex-n d${r.depth}${r.node.id === state.sel ? " is-sel" : ""}${r.node.built ? "" : " is-dim"}`}
                onClick={() => dispatch({ t: "select", id: r.node.id })}
              >
                <span className="ex-n-chev">{r.hasChildren ? <Icon name={r.open ? "chevronDown" : "chevronRight"} size={12} /> : null}</span>
                {r.node.hex && <span className="ex-hex">{r.node.hex}</span>}
                <span className="ex-n-l">{label(r.node, state.lang)}</span>
                {r.node.risk && <span className={`ex-risk r-${r.node.risk}`}>[{r.node.risk}]</span>}
              </div>
            ))}
            {rows.length === 0 && <p className="ex-line ex-dim">nothing matches  Esc</p>}
          </div>
          <div className={`ex-prompt${state.input.kind !== "none" ? " is-live" : ""}`} role="status">
            {prompt}
          </div>
        </nav>

        <section className="ex-ws" aria-label="Workspace">
          <div className="ex-tabs" role="tablist">
            {state.tabs.map((id, i) => (
              <span key={id} className={`ex-tab${i === state.active ? " is-on" : ""}`}>
                <button type="button" role="tab" aria-selected={i === state.active} onClick={() => dispatch({ t: "tab", n: i + 1 })}>
                  {tabTitle(tree, id, state.lang)}
                </button>
                <button type="button" className="ex-x" aria-label={`Close ${tabTitle(tree, id, state.lang)}`} onClick={() => dispatch({ t: "closeTab", n: i + 1 })}>
                  <Icon name="close" size={10} />
                </button>
              </span>
            ))}
          </div>
          <div className="ex-pane" role="tabpanel">
            {state.help ? (
              <section className="ex-helpbox" aria-label="Key help">
                <h2>keys</h2>
                <dl className="ex-kv">
                  {HELP_KEYS.map(([k, v]) => (
                    <div key={k} className="ex-kv-row">
                      <dt className="ex-hex">{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
                <p className="ex-dim">Esc or ? closes this</p>
              </section>
            ) : activeId ? (
              <Pane node={findNode(tree, activeId)} ctx={{ api, rules, ...(state.hint ? { hint: state.hint } : {}), ...(status ? { status } : {}), ...(vehicle ? { vehicle } : {}), statusAt, vehicleAt, now, ...(log.meta ? { log: log.meta } : {}), entries: log.entries, scan, onChanged, onConnected, tree, lang: state.lang, onOpenSimple: (r) => onSimple(r) }} />
            ) : (
              <section className="ex-empty" aria-label="Start">
                <h2>start</h2>
                <p className="ex-line">{vehicle ? `${vehicle.modules.length} modules on this car. Nothing is open yet.` : "no scan yet. Nothing to open."}</p>
                {vehicle && (
                  <>
                    <p className="ex-line ex-dim">g 40  jump to a module by its address</p>
                    <p className="ex-line ex-dim">F4 F5 F6 F9  faults, live values, coding bytes, frame console of the chosen module</p>
                    <p className="ex-line ex-dim">F3  scan table   F2  link   F8  rules   Ctrl+K  palette   ?  every key</p>
                  </>
                )}
              </section>
            )}
          </div>
        </section>

        <aside className="ex-insp" aria-label="Inspector">
          <h2>inspector</h2>
          {node ? (
            <dl className="ex-kv">
              <div className="ex-kv-row"><dt>key</dt><dd className="ex-hex">{node.id}</dd></div>
              <div className="ex-kv-row"><dt>de</dt><dd>{node.de}</dd></div>
              <div className="ex-kv-row"><dt>en</dt><dd>{node.en}</dd></div>
              {node.hex && <div className="ex-kv-row"><dt>addr</dt><dd className="ex-hex">{node.hex}</dd></div>}
              {node.risk && <div className="ex-kv-row"><dt>risk</dt><dd>[{node.risk}] {RISK_WORD[node.risk]}</dd></div>}
              <div className="ex-kv-row"><dt>pane</dt><dd>{node.built ? "built" : (node.note ?? "not in this build")}</dd></div>
              <div className="ex-kv-row"><dt>lang</dt><dd>{state.lang === "both" ? "both" : state.lang === "orig" ? "original" : "english"}  L</dd></div>
            </dl>
          ) : (
            <p className="ex-dim">nothing chosen</p>
          )}
        </aside>
      </div>

      <LogPane entries={log.entries} meta={log.meta} error={log.error} open={state.log} onToggle={() => dispatch({ t: "log" })} />

      <footer className="ex-foot" aria-label="Function keys">
        <div className="ex-fkeys">
          {FKEYS.map((k) => {
            const off = k.needsModule && !hasModule;
            return (
              <button key={k.key} type="button" className={`ex-fk${off ? " is-off" : ""}`} aria-disabled={off} aria-keyshortcuts={k.key} title={off ? "choose a module first" : undefined} onClick={() => dispatch(k.key === "F1" ? { t: "help" } : { t: "fn", n: footerKey(k.key) })}>
                <b>{k.key}</b>
                <span className="ex-fw">{k.word}</span>
              </button>
            );
          })}
        </div>
        <span className="ex-fhint ex-dim">{paneHints(activeId)}</span>
      </footer>

      {pal && (
        <div className="ex-pal" role="dialog" aria-label="Command palette" aria-modal="false">
          <p className="ex-pal-in">
            <span className="ex-dim">:</span> {pal.buf}
            <i className="ex-caret" />
          </p>
          <ul className="ex-pal-l" role="listbox" aria-label="Matches">
            {pal.list.map((c, i) => (
              <li key={`${c.complete}-${i}`} role="option" aria-selected={i === pal.sel} className={`${i === pal.sel ? "is-sel" : ""}${c.why ? " is-off" : ""}`}>
                {c.text}
              </li>
            ))}
          </ul>
          <p className="ex-pal-f ex-dim">{state.msg || pal.list[pal.sel]?.why || "Up Down choose  Tab complete  Enter run  Esc close"}</p>
        </div>
      )}
    </div>
  );
}
