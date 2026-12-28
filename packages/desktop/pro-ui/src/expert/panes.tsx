// What a tab shows. Dense key and value rows, hex first, every pane ends with where the values came from and how old they are.
// Look only: nothing here calls anything that changes the car.
import { useEffect, useState } from "react";
import { Button } from "@opendiag/ui";
import type { ReactNode } from "react";
import type { LogEntry, LogReply, ModuleFaultsReply, ProApi, Status, VaultMeta, Vehicle } from "../bridge.ts";
import { addressOfId, findNode, label } from "./model.ts";
import type { Lang, TNode } from "./model.ts";
import { ageWord } from "./strip.ts";
import { chainLine } from "./log.ts";
import { LinkScreen } from "./link-screen.tsx";
import { ScanPane } from "./scan-pane.tsx";
import { FaultPane } from "./fault-pane.tsx";
import { DidPane } from "./did-pane.tsx";
import { SourcesPane } from "./sources-pane.tsx";
import { HistoryPane } from "./history-pane.tsx";
import { CodingPane } from "./coding-pane.tsx";
import { RulesPane } from "./rules-pane.tsx";
import { SrsPane } from "./srs-pane.tsx";
import type { RulesState } from "./hooks.ts";
import type { Hint } from "./state.ts";
import { ConsolePane } from "./console-pane.tsx";
import type { ScanState } from "./scan-pane.tsx";

export interface PaneCtx {
  api: ProApi;
  status?: Status;
  vehicle?: Vehicle;
  /** When each reply arrived, ms since 1970. */
  statusAt: number;
  vehicleAt: number;
  now: number;
  log?: LogReply;
  /** The frames the log pane holds, for the reply-time chart. */
  entries: readonly LogEntry[];
  scan: ScanState;
  onChanged: () => void;
  onConnected: () => void;
  tree: readonly TNode[];
  lang: Lang;
  onOpenSimple: (route: string) => void;
  rules: RulesState;
  hint?: Hint;
}

export function KV({ rows }: { rows: readonly (readonly [string, ReactNode, string?])[] }) {
  return (
    <dl className="ex-kv">
      {rows.map(([k, v, tone]) => (
        <div key={k} className="ex-kv-row">
          <dt>{k}</dt>
          <dd className={tone ? `t-${tone}` : undefined}>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

const Src = ({ src, at, now }: { src: string; at: number; now: number }) => (
  <p className="ex-src">
    Read from {src}, {at ? ageWord(now - at) : "not yet"}
  </p>
);

const yes = (b: boolean): string => (b ? "yes" : "no");

function moduleRows(m: Vehicle["modules"][number]): [string, ReactNode, string?][] {
  return [
    ["address", <span key="a" className="ex-hex">{m.hex}</span>],
    ["name", m.name],
    ["function", m.function],
    ["answered", yes(m.answered), m.answered ? "ok" : "alert"],
    ["access", m.protected ? "[X] protected, read only" : "[R] look only here", m.protected ? "warn" : undefined],
    ...(m.reason ? ([["why", m.reason]] as [string, ReactNode][]) : []),
  ];
}

function NotBuilt({ node, lang }: { node: TNode; lang: Lang }) {
  return (
    <div className="ex-empty">
      <p>
        {label(node, lang)}  {node.risk ? `[${node.risk}]` : ""}
      </p>
      <p className="ex-dim">{node.note ?? "not in this build"}</p>
    </div>
  );
}

function Backups({ ctx }: { ctx: PaneCtx }) {
  const [rows, setRows] = useState<VaultMeta[]>();
  const [err, setErr] = useState("");
  const [at, setAt] = useState(0);
  useEffect(() => {
    let live = true;
    ctx.api.vault().then(
      (x) => {
        if (!live) return;
        setRows(x);
        setAt(Date.now());
      },
      (e: unknown) => live && setErr(e instanceof Error ? e.message : "read failed"),
    );
    return () => {
      live = false;
    };
  }, [ctx.api]);
  if (err) return <p className="ex-line t-alert">FAIL  {err}</p>;
  if (!rows) return <p className="ex-line ex-dim">WAIT  reading the vault</p>;
  return (
    <>
      <p className="ex-line">
        {rows.length} saved cop{rows.length === 1 ? "y" : "ies"}  {rows.filter((r) => !r.ok).length} failed verify
      </p>
      {rows.length > 0 && (
        <table className="ex-table">
          <thead>
            <tr>
              <th>#</th>
              <th>kind</th>
              <th>label</th>
              <th>made</th>
              <th>ok</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td className="ex-hex">{b.seq}</td>
                <td>{b.kind}</td>
                <td>{b.label}</td>
                <td className="ex-hex">{b.created.slice(0, 19).replace("T", " ")}</td>
                <td className={b.ok ? "t-ok" : "t-alert"}>{b.ok ? "OK" : (b.problem ?? "FAIL")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="ex-line">
        <Button variant="link" size="xs" onClick={() => ctx.onOpenSimple("backups")}>
          open the Simple Backups screen
        </Button>
      </p>
      <Src src="pro:vault" at={at} now={ctx.now} />
    </>
  );
}

/** One tab. `node` is the tab's node; an id that is no longer in the tree is told so, never drawn empty. */
export function Pane({ node, ctx }: { node: TNode | undefined; ctx: PaneCtx }) {
  if (!node) return <p className="ex-line ex-dim">gone  this node is not on the car any more</p>;
  const { status: s, vehicle: v } = ctx;
  const id = node.id;
  const address = addressOfId(id);
  const mod = address === undefined ? undefined : v?.modules.find((m) => m.address === address);
  const sub = id.split(":")[2];

  if (id === "link:profile") return <LinkScreen lang={ctx.lang} api={ctx.api} {...(s ? { status: s } : {})} entries={ctx.entries} now={ctx.now} onChanged={ctx.onConnected} />;

  if (id === "modules:scan") return <ScanPane scan={ctx.scan} now={ctx.now} />;

  if (id === "link:trace")
    return (
      <>
        <KV
          rows={[
            ["frames kept", ctx.log ? `${ctx.log.count} of ${ctx.log.cap}` : "-"],
            ["dropped", ctx.log ? String(ctx.log.dropped) : "-"],
            ["hash chain", ctx.log ? chainLine(ctx.log) : "-", ctx.log ? (ctx.log.chainOk ? "ok" : "alert") : undefined],
            ["redaction", "unlock and authentication data never stored"],
            ["not logged", "the first read and scan while an ENET link is opened"],
          ]}
        />
        <p className="ex-line ex-dim">Open Show frame log at the bottom (Ctrl+J) to watch the frames as they happen.</p>
        <Src src="pro:log-read" at={ctx.log ? ctx.now : 0} now={ctx.now} />
      </>
    );

  if (id === "car:identity")
    return (
      <>
        <KV
          rows={[
            ["vin", <span key="v" className="ex-hex">{v?.vin || s?.vin || "-"}</span>],
            ["model", v?.model ?? "-"],
            ["adapter", v?.adapter.label ?? "-"],
            ["battery", v?.battery || "-"],
            ["modules", v ? `${v.modules.length} found  ${v.modules.filter((m) => m.answered).length} answered` : "no scan yet"],
            ["with faults", v ? String(v.modules.filter((m) => m.faultCount > 0).length) : "-"],
          ]}
        />
        <Src src="pro:vehicle" at={ctx.vehicleAt} now={ctx.now} />
      </>
    );

  if (id === "work:jobs")
    return (
      <>
        <KV
          rows={[
            ["running", s?.job ? `${s.job.kind}  ${s.job.phase}${s.job.cancelling ? "  stopping" : ""}` : "none"],
            ["can stop", s?.job ? yes(s.job.canCancel) : "-"],
            ["busy", s ? yes(s.busy) : "-"],
            ["lock", s?.carLock.state ?? "-"],
          ]}
        />
        <p className="ex-line ex-dim">Jobs are started from the Simple screens only. Expert cannot start one.</p>
        <Src src="pro:status" at={ctx.statusAt} now={ctx.now} />
      </>
    );

  if (id === "work:backups") return <Backups ctx={ctx} />;

  if (id === "work:rules") return <RulesPane rules={ctx.rules} />;

  if (id === "work:history") return <HistoryPane api={ctx.api} resetKey={ctx.vehicleAt} />;
  if (id === "work:sources") return <SourcesPane api={ctx.api} now={ctx.now} resetKey={ctx.vehicleAt} />;

  if (address !== undefined && !mod) {
    const row = ctx.scan.rows.find((r) => r.address === address);
    if (!row) return <p className="ex-line ex-dim">gone  0x{address.toString(16).toUpperCase().padStart(2, "0")} is not on this car</p>;
    return (
      <>
        <KV
          rows={[
            ["address", <span key="a" className="ex-hex">{row.hex}</span>],
            ["name", row.short],
            ["function", row.long],
            ["status", row.status, row.status === "FAIL" ? "alert" : undefined],
            ["why", row.reason || "-"],
            ["answer time", row.ms === null ? "-" : `${row.ms.toFixed(1)} ms`],
            ["access", row.protected ? "[X] protected, read only" : "[R] look only here"],
          ]}
        />
        <p className="ex-line ex-dim">Silence is not a clean bill. Nothing can be read from a module that does not answer, and a check counts it as unknown.</p>
        <Src src="pro:scan-read" at={ctx.scan.reply?.at ?? 0} now={ctx.now} />
      </>
    );
  }

  if (mod && sub === undefined)
    return (
      <>
        <KV rows={[...moduleRows(mod), ["faults", `${mod.faultCount}  ${mod.activeCount} active  ${mod.permanentCount} permanent`, mod.activeCount ? "warn" : undefined]]} />
        <ul className="ex-children">
          {(findNode(ctx.tree, id)?.children ?? []).map((c) => (
            <li key={c.id}>
              <span className="ex-risk">[{c.risk}]</span> {label(c, ctx.lang)} <span className="ex-dim">{c.built ? "" : (c.note ?? "")}</span>
            </li>
          ))}
        </ul>
        <Src src="pro:vehicle" at={ctx.vehicleAt} now={ctx.now} />
      </>
    );
  if (mod && sub === "identity")
    return (
      <>
        <KV rows={moduleRows(mod)} />
        <Src src="pro:vehicle" at={ctx.vehicleAt} now={ctx.now} />
      </>
    );
  if (mod && sub === "srs" && mod.address === 0x01) return <SrsPane api={ctx.api} title={`${mod.hex} ${mod.name}`} now={ctx.now} onOpen={() => ctx.onOpenSimple("srs")} />;
  if (mod && sub === "faults") return <FaultPane {...(mod.address === 0x01 ? { onInvestigate: () => ctx.onOpenSimple("srs") } : {})} api={ctx.api} rules={ctx.rules.list} subjects={ctx.rules.subjects} {...(ctx.hint ? { hint: ctx.hint } : {})} address={mod.address} title={`${mod.hex} ${mod.name}`} lang={ctx.lang} now={ctx.now} resetKey={ctx.vehicleAt} vin={ctx.vehicle?.vin ?? ""} />;
  if (mod && sub === "live") return <DidPane api={ctx.api} rules={ctx.rules.list} subjects={ctx.rules.subjects} {...(ctx.hint ? { hint: ctx.hint } : {})} address={mod.address} title={`${mod.hex} ${mod.name}`} protectedModule={mod.protected} realCar={ctx.status?.stage === "car"} vin={ctx.vehicle?.vin ?? ""} lang={ctx.lang} now={ctx.now} />;

  if (mod && sub === "coding") return <CodingPane api={ctx.api} address={mod.address} title={`${mod.hex} ${mod.name}`} {...(ctx.status ? { status: ctx.status } : {})} now={ctx.now} vin={ctx.vehicle?.vin ?? ""} />;
  if (mod && sub === "raw") return <ConsolePane api={ctx.api} address={mod.address} title={`${mod.hex} ${mod.name}`} {...(ctx.status ? { status: ctx.status } : {})} entries={ctx.entries} {...(ctx.log ? { meta: ctx.log } : {})} protectedModule={mod.protected} now={ctx.now} />;

  return <NotBuilt node={node} lang={ctx.lang} />;
}
