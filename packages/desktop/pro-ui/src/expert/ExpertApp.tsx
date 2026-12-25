// The Expert window: status strip on top, tree on the left, tabs and a pane in the middle, an inspector on the right,
// the frame log along the bottom. Look only. It reads through the Pro bridge and starts nothing.
import type { ComponentProps, KeyboardEvent as RKeyEvent, ReactNode } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, toast } from "@opendiag/ui";
import type { LogEntry, LogReply, ProApi, Status, Vehicle } from "../bridge.ts";
import { isStopKey, safeModeStrip, STOP_KEYS } from "../safe-mode.ts";
import { ignoreTarget, HELP_KEYS, mapKey } from "./keys.ts";
import { paneHints } from "./palette-rules.ts";
import type { RulesState } from "./hooks.ts";
import { useFrameLog, useNow } from "./hooks.ts";
import { chainLine, clock, DIR, rowTone, targetHex } from "./log.ts";
import { findNode, labelParts, RISK_SHORT, RISK_WORD, tabTitle, visibleRows } from "./model.ts";
import type { TNode } from "./model.ts";
import { Pane } from "./panes.tsx";
import type { ScanState } from "./scan-pane.tsx";
import { chosenModule, filterOf, paletteList } from "./state.ts";
import type { Action, ExState } from "./state.ts";
import { shownValue, stripFields } from "./strip.ts";
import { moduleOfTab, SECTIONS, sectionOf } from "./sections.ts";
import type { Section } from "./sections.ts";
import { ModeSwitch, switchOff } from "./mode-switch.tsx";
import { UpdateCheck } from "./update-check.tsx";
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

type IconName = ComponentProps<typeof Icon>["name"];
const SECTION_ICON: Record<Section["id"], IconName> = { faults: "alert", live: "gauge", coding: "sliders", raw: "table", scan: "module", link: "ethernet", rules: "filter" };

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
        <button type="button" className="ex-fold" onClick={onToggle} aria-expanded={open} aria-controls="ex-log-body" title="Show or hide the frame log (Ctrl+J)">
          <Icon name={open ? "chevronDown" : "chevronRight"} size={12} />
          <b>Frame log</b>
          <i>every message to and from the car</i>
        </button>
        <span className={meta ? (meta.chainOk ? "t-ok" : "t-alert") : "ex-dim"}>{error ? `Failed: ${error}` : meta ? chainLine(meta) : "Waiting"}</span>
      </header>
      {open && (
        <ul
          id="ex-log-body"
          ref={box}
          className="ex-log-b"
          tabIndex={0}
          aria-label="Frames, newest last"
          onScroll={(ev) => {
            const el = ev.currentTarget;
            pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
          }}
        >
          {entries.length === 0 && <li className="ex-lr ex-dim">Nothing sent yet. Open the Scan tab to read the car.</li>}
          {entries.map((e) => (
            <LogRow key={e.seq} e={e} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Left and Right move between the tabs, Home and End go to the ends. Enter or Space then opens the focused one. */
function tabKeys(e: RKeyEvent<HTMLDivElement>): void {
  const keys = ["ArrowLeft", "ArrowRight", "Home", "End", "Delete"];
  if (!keys.includes(e.key)) return;
  if (e.key === "Delete") {
    const x = (document.activeElement as HTMLElement | null)?.parentElement?.querySelector<HTMLButtonElement>(".ex-x");
    if (x) { e.preventDefault(); x.click(); }
    return;
  }
  const tabs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const at = tabs.findIndex((t) => t === document.activeElement);
  if (at < 0 || !tabs.length) return;
  e.preventDefault();
  const to = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (at + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
  tabs[to]?.focus();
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
      if (t && ignoreTarget({ tag: t.tagName, editable: t.isContentEditable, inDialog: t.closest?.('[role="dialog"]') != null || document.querySelector('[role="dialog"][aria-modal="true"]') != null, ownsArrows: t.closest?.("[data-own-arrows]") != null, inTablist: t.closest?.('[role="tablist"]') != null }, e.key)) return;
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
  const activeSec = sectionOf(activeId);
  const fields = stripFields(status, vehicle, Boolean(error));
  const prompt = state.input.kind === "palette" ? `: ${state.input.buf}_` : state.input.kind === "goto" ? `g ${state.input.buf}_` : state.input.kind === "filter" ? `/ ${state.input.buf}_` : state.filter ? `/ ${state.filter}  Esc clears` : "g: jump to a module   /: filter";

  const hasModule = chosenModule(state, tree) !== undefined;
  // The module the tabs act on: the one the open tab belongs to, else the one chosen in the tree.
  const ctxId = moduleOfTab(activeId) ?? chosenModule(state, tree);
  const ctxNode = ctxId ? findNode(tree, ctxId) : undefined;
  const ctxParts = ctxNode ? labelParts(ctxNode, state.lang) : undefined;
  const pal = state.input.kind === "palette" ? { buf: state.input.buf, sel: state.input.sel, list: paletteList(state, tree, state.input.buf) } : undefined;
  // Tabs that are not one of the seven (identity, jobs, backups, sources, trace) sit after them and can be closed.
  const extras = state.tabs.map((id, i) => ({ id, i })).filter((x) => !sectionOf(x.id));
  const [introGone, setIntroGone] = useState(false);
  const [showUpdates, setShowUpdates] = useState(false);
  const intro = !introGone && state.tabs.length === 0;
  const firstEnabled = Math.max(0, SECTIONS.findIndex((x) => !x.needsModule || hasModule));
  const panelOwner = activeSec ? `ex-tab-${activeSec.id}` : activeId ? `ex-tab-x-${activeId}` : undefined;

  return (
    <div className="ex" data-mode="expert">
      <header className="ex-top">
        <span className="ex-brand">
          <span className="ex-tile"><Icon name="obd" size={14} /></span>
          OpenDiag Pro
        </span>
        <ModeSwitch mode="expert" onChange={(m) => m === "simple" && onSimple()} off={switchOff(status)} />
        <SafeSeg api={api} {...(status ? { status } : {})} statusAt={statusAt} onChanged={onChanged} />
        <button type="button" className="ex-btn ex-help" onClick={() => dispatch({ t: "palette" })} aria-keyshortcuts="Control+K" title="Jump to a module, a value or a fault code (Ctrl+K)">
          Commands
        </button>
        <button type="button" className="ex-btn" onClick={() => dispatch({ t: "help" })} aria-keyshortcuts="?" title="Every key (?)">
          Keys
        </button>
        <button type="button" className="ex-btn" aria-expanded={showUpdates} aria-controls="ex-updates" onClick={() => setShowUpdates((v) => !v)} title="Settings: check for updates">
          Settings
        </button>
      </header>
      {showUpdates && (
        <section id="ex-updates" className="ex-update" aria-label="Updates">
          <UpdateCheck api={api} onError={(e) => toast(e instanceof Error ? e.message : "Something went wrong.")} />
        </section>
      )}
      <div className="ex-strip" role="status" aria-label="Car and link status">
        {fields.map((f) => (
          <span key={f.key} className={`ex-f t-${f.tone}`}>
            <i>{f.label}</i> <b>{shownValue(f)}</b>
          </span>
        ))}
      </div>

      <div className="ex-notices">{notices}</div>

      <div className="ex-tabs-row">
        <div className="ex-tabs" role="tablist" aria-label="Screens" onKeyDown={tabKeys}>
          {SECTIONS.map((sec, i) => {
            const off = sec.needsModule && !hasModule;
            const on = activeSec?.id === sec.id;
            return (
              <button
                key={sec.id}
                id={`ex-tab-${sec.id}`}
                type="button"
                role="tab"
                className={`ex-tab${on ? " is-on" : ""}${off ? " is-off" : ""}${i === 4 ? " is-gap" : ""}`}
                aria-selected={on}
                aria-controls="ex-panel"
                aria-disabled={off}
                tabIndex={on || (!activeSec && i === firstEnabled) ? 0 : -1}
                title={off ? `${sec.de}. Choose a module first, then open this tab.` : `${sec.de}. ${sec.about}.`}
                onClick={() => dispatch({ t: "section", n: i + 1 })}
              >
                <span className="ex-tile"><Icon name={SECTION_ICON[sec.id]} size={14} /></span>
                <span className="ex-tab-t">
                  <b>{sec.word}</b>
                  <i>{sec.de}</i>
                </span>
              </button>
            );
          })}
          {extras.map(({ id, i }) => (
            <span key={id} role="presentation" className={`ex-tab ex-tab-x${i === state.active ? " is-on" : ""}`}>
              <button id={`ex-tab-x-${id}`} type="button" role="tab" className="ex-tab-b" aria-selected={i === state.active} aria-controls="ex-panel" tabIndex={i === state.active ? 0 : -1} onClick={() => dispatch({ t: "tab", n: i + 1 })}>
                <span className="ex-tab-t"><b>{tabTitle(tree, id, state.lang)}</b></span>
              </button>
              <button type="button" tabIndex={-1} className="ex-x" aria-label={`Close ${tabTitle(tree, id, state.lang)}`} onClick={() => dispatch({ t: "closeTab", n: i + 1 })}>
                <Icon name="close" size={10} />
              </button>
            </span>
          ))}
        </div>
      </div>

      <div className={`ex-main${state.insp ? "" : " no-insp"}`}>
        <nav className="ex-tree" aria-label="Tree">
          <div ref={treeEl} className="ex-tree-b" role="tree" tabIndex={0} aria-activedescendant={`ex-n-${state.sel}`}>
            {rows.map((r) => {
              const parts = labelParts(r.node, state.lang);
              return (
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
                  <span className="ex-n-l" title={`${parts.main}${parts.sub ? " " + parts.sub : ""}`}>
                    {parts.main}
                    {parts.sub && <i className="ex-n-s"> {parts.sub}</i>}
                  </span>
                  {r.node.risk && r.node.risk !== "R" && (
                    <span className={`ex-risk r-${r.node.risk}`} title={RISK_WORD[r.node.risk]}>
                      {RISK_SHORT[r.node.risk]}
                    </span>
                  )}
                </div>
              );
            })}
            {rows.length === 0 && <p className="ex-line ex-dim">Nothing matches. Esc clears the filter.</p>}
          </div>
          <div className={`ex-prompt${state.input.kind !== "none" ? " is-live" : ""}`} role="status">
            {prompt}
          </div>
        </nav>

        <section className="ex-ws" aria-label="Workspace">
          <div className="ex-ctx">
            {ctxNode && ctxParts ? (
              <span className="ex-chip" title="The module the first four tabs act on. Press g to change it.">
                <span className="ex-tile"><Icon name="module" size={12} /></span>
                <span className="ex-hex">{ctxNode.hex}</span>
                <b>{ctxParts.main}</b>
                {ctxParts.sub && <i>{ctxParts.sub}</i>}
              </span>
            ) : (
              <span className="ex-chip is-none">No module chosen</span>
            )}
            <span className={`ex-ctx-msg${state.msg ? " t-warn" : " ex-dim"}`} role="status">
              {state.msg || (intro ? "Pick a module on the left, then a tab." : "")}
            </span>
            {intro && !state.msg && (
              <button type="button" className="ex-x ex-intro-x" aria-label="Hide this hint" onClick={() => setIntroGone(true)}>
                <Icon name="close" size={10} />
              </button>
            )}
            <span className="ex-ctx-tools">
              <button type="button" className="ex-tg ex-tg-insp" aria-pressed={state.insp} aria-keyshortcuts="i" title="Show or hide the details column (i)" onClick={() => dispatch({ t: "insp" })}>
                <Icon name="info" size={12} /> Details
              </button>
              <button type="button" className="ex-tg" aria-pressed={state.log} aria-keyshortcuts="Control+J" title="Show or hide the frame log (Ctrl+J)" onClick={() => dispatch({ t: "log" })}>
                <Icon name="list" size={12} /> Log
              </button>
            </span>
          </div>
          <div className="ex-pane" id="ex-panel" role="tabpanel" {...(panelOwner && !state.help ? { "aria-labelledby": panelOwner } : { "aria-label": state.help ? "Key help" : "Start" })}>
            {state.help ? (
              <section className="ex-helpbox" aria-label="Key help">
                <h2>Keys</h2>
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
                <h2>Start here</h2>
                <p className="ex-lead">{vehicle ? `${vehicle.modules.length} modules found on this car. Nothing is open yet.` : "No scan yet, so there is nothing to open."}</p>
                <div className="ex-starts">
                  <button type="button" className="ex-start" onClick={() => dispatch({ t: "section", n: 6 })}>
                    <span className="ex-tile"><Icon name="ethernet" size={16} /></span>
                    <b>Connect</b>
                    <span>Choose how this window reaches the car.</span>
                  </button>
                  <button type="button" className="ex-start" onClick={() => dispatch({ t: "section", n: 5 })}>
                    <span className="ex-tile"><Icon name="module" size={16} /></span>
                    <b>Scan</b>
                    <span>See which modules answer.</span>
                  </button>
                  <button type="button" className="ex-start" disabled={!vehicle} onClick={() => dispatch({ t: "goto" })}>
                    <span className="ex-tile"><Icon name="search" size={16} /></span>
                    <b>Pick a module</b>
                    <span>{vehicle ? "Press g and its address, such as 40." : "Needs a scan first."}</span>
                  </button>
                </div>
              </section>
            )}
          </div>
        </section>

        {state.insp && (
          <aside className="ex-insp" aria-label="Details">
            <header className="ex-insp-h">
              <h2>Details</h2>
              <button type="button" tabIndex={-1} className="ex-x" aria-label="Hide details" title="Hide details (i)" onClick={() => dispatch({ t: "insp" })}>
                <Icon name="chevronRight" size={12} />
              </button>
            </header>
            {node ? (
              <dl className="ex-kv">
                <div className="ex-kv-row"><dt>Name</dt><dd>{labelParts(node, "en").main}</dd></div>
                {node.de !== node.en && <div className="ex-kv-row"><dt>German</dt><dd>{node.de}</dd></div>}
                {node.hex && <div className="ex-kv-row"><dt>Address</dt><dd className="ex-hex">{node.hex}</dd></div>}
                {node.risk && <div className="ex-kv-row"><dt>Access</dt><dd>{RISK_SHORT[node.risk]}. {RISK_WORD[node.risk]}</dd></div>}
                <div className="ex-kv-row"><dt>Screen</dt><dd>{node.built ? "available" : (node.note ?? "not in this build")}</dd></div>
                <div className="ex-kv-row"><dt>Id</dt><dd className="ex-hex">{node.id}</dd></div>
                <div className="ex-kv-row"><dt>Names</dt><dd>{state.lang === "both" ? "English, then German" : state.lang === "orig" ? "German only" : "English only"} (L)</dd></div>
              </dl>
            ) : (
              <p className="ex-dim">Nothing chosen. Pick a row in the tree.</p>
            )}
          </aside>
        )}
      </div>

      <LogPane entries={log.entries} meta={log.meta} error={log.error} open={state.log} onToggle={() => dispatch({ t: "log" })} />

      <footer className="ex-foot" aria-label="Hints">
        <span className="ex-fhint">{paneHints(activeId)}</span>
        <span className="ex-dim ex-fend">Ctrl+K commands   ? all keys</span>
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
