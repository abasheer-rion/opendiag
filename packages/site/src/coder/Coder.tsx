import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Dialog, FilterChip, Icon, IconButton, KeyValues, Meter, PageHeader, Panel, SearchInput, Segmented, Select, Shell, Stat, Toaster, Toggle, toast, type NavGroup } from "@opendiag/ui";
import { ThemeToggle } from "../components/ThemeToggle.tsx";
import { applyChanges, restoreChanges, STEP_LABEL, UNSAVED, type Result, type StepId } from "./apply.ts";
import { BACKUPS_KEY, CAR_KEY, browserStorage, loadCar, openStore, saveCar, type Backup } from "./backups.ts";
import { SimCar } from "./car.ts";
import { FEATURES, FILTERS, GROUPS, STATUS_LABEL, feature, searchFeatures, valueLabel, type Feature, type Filter, type GroupId, type Values } from "./catalogue.ts";
import { chargeEstimate, ENGINE_MEMORY, INFO_MEMORY, PENDING, PERMANENT, type SimFault } from "./faults.ts";

const SECTIONS = ["Faults", "Change", "Saved"] as const;
const NAV: NavGroup[] = SECTIONS.map((s) => ({
  id: s,
  label: s,
  items: GROUPS.filter((g) => g.section === s).map((g) => ({ id: g.id, label: g.label, icon: g.icon, href: `#${g.id}` })),
}));
const FAULT_LISTS: Partial<Record<GroupId, readonly SimFault[]>> = { engine: ENGINE_MEMORY, info: INFO_MEMORY, permanent: PERMANENT, pending: PENDING };

const VIEWS = [["cards", "Cards"], ["rows", "Rows"], ["compact", "Compact"]] as const;
type View = (typeof VIEWS)[number][0];
const VIEW_KEY = "opendiag.coder.view";
const storedView = (): View => {
  try {
    const v = window.localStorage.getItem(VIEW_KEY);
    return VIEWS.find(([id]) => id === v)?.[0] ?? "cards";
  } catch {
    return "cards";
  }
};

const groupFromHash = (): GroupId => GROUPS.find((g) => `#${g.id}` === window.location.hash)?.id ?? "lighting";
const pause = () => new Promise<void>((r) => window.setTimeout(r, 350));
const when = (iso: string) => new Date(iso).toLocaleString();

interface Job {
  title: string;
  changes: Values;
  label: string;
  steps: StepId[];
  running: boolean;
  result?: Result;
}

const RESULT_TEXT = (r: Result): string => {
  switch (r.status) {
    case "done": return "Done. Read back and matching.";
    case "unchanged": return "Already set that way.";
    case "stopped": return `Nothing was changed. ${r.reason}`;
    case "restored": return `${r.reason} Your old values were put back.`;
    case "not-restored": return `${r.reason} The old values could not be put back. Restore the backup from Backups.`;
  }
};

export function Coder() {
  const kv = useRef(browserStorage());
  const [store] = useState(() => openStore(kv.current));
  const [car, setCar] = useState<Record<string, number>>(() => loadCar(kv.current));
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [group, setGroup] = useState<GroupId>(groupFromHash);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [info, setInfo] = useState<Feature>();
  const [view, setView] = useState<View>(storedView);
  const pickView = (v: View) => {
    setView(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Not saved: the choice lasts until the tab closes.
    }
  };
  const [job, setJob] = useState<Job>();
  const [drop, setDrop] = useState(false);
  const [, setSaved] = useState(0);
  const head = useRef<HTMLDivElement>(null);
  const steps = useRef<HTMLDivElement>(null);
  const hadJob = useRef(false);
  /** True once the car's settings could not be saved: this tab then holds the newest ones. */
  const unsaved = useRef(false);

  const focusHead = () => head.current?.focus({ preventScroll: true });
  useEffect(() => {
    // The dialog gives focus back to its opener. If that is gone, take it to the heading.
    if (!job && hadJob.current && document.activeElement === document.body) focusHead();
    hadJob.current = job !== undefined;
  }, [job]);
  useEffect(() => {
    if (job?.running) steps.current?.focus();
  }, [job?.running]);

  // Another tab changed the simulated car or its backups.
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key === BACKUPS_KEY) return setSaved((n) => n + 1);
      if (e.key !== CAR_KEY && e.key !== null) return;
      setCar(loadCar(kv.current));
      setEdits({});
      setJob((j) => (j && (j.running || j.result) ? j : undefined));
    };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);

  useEffect(() => {
    const on = () => {
      setGroup(groupFromHash());
      setQuery("");
      setFilter("all");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const shown = useMemo<Values>(() => ({ ...car, ...edits }), [car, edits]);
  const changed = Object.entries(edits);
  const searching = query.trim() !== "" || filter !== "all";

  const set = (id: string, v: number) =>
    setEdits((e) => {
      const next = { ...e, [id]: v };
      if (car[id] === v) delete next[id];
      return next;
    });

  const review = () => {
    setDrop(false);
    setJob({ title: "Review changes", changes: edits, label: `Before ${changed.length === 1 ? feature(changed[0]![0])?.name : `${changed.length} changes`}`, steps: [], running: false });
  };

  const storedCar = () => {
    try {
      return !unsaved.current && kv.current?.getItem(CAR_KEY) ? loadCar(kv.current) : car;
    } catch {
      return car;
    }
  };

  const run = async (j: Job, dropLink: boolean, allowUnsaved = false) => {
    setJob({ ...j, running: true, steps: [], result: undefined });
    const apply = async () => {
      const sim = new SimCar(storedCar(), { dropOnWrite: dropLink });
      const result = await applyChanges({
        car: sim,
        store,
        changes: j.changes,
        label: j.label,
        allowUnsaved,
        onStep: async (s) => {
          setJob((x) => x && { ...x, steps: [...x.steps, s] });
          await pause();
        },
      });
      const now = sim.snapshot();
      setCar(now);
      if (result.status !== "stopped") unsaved.current = !saveCar(kv.current, now);
      if (result.status === "done" || result.status === "unchanged") setEdits({});
      setJob((x) => x && { ...x, running: false, result });
    };
    // One tab writes at a time, where the browser can arrange it.
    await (navigator.locks ? navigator.locks.request("opendiag.coder", apply) : apply());
  };

  const restore = (b: Backup) => {
    const changes = restoreChanges(car, b);
    if (Object.keys(changes).length === 0) return toast("Already set that way.");
    setDrop(false);
    setJob({ title: "Restore backup", changes, label: "Before restore", steps: [], running: false });
  };

  const close = useCallback(() => setJob((j) => (j?.running ? j : undefined)), []);
  const title = searching ? "Results" : GROUPS.find((g) => g.id === group)!.label;
  const list = searching ? searchFeatures(filter, query) : FEATURES.filter((f) => f.group === group);
  const faults = searching ? undefined : FAULT_LISTS[group];

  return (
    <>
      <Shell
        brand={{ name: "OpenDiag", href: "/" }}
        workspace={<span className="ui-label">Web coder</span>}
        nav={NAV}
        activeId={group}
        onNavigate={(n) => {
          setQuery("");
          setFilter("all");
          window.location.hash = n.id;
        }}
        topLeft={<span className="coder-car">2017 F30 320i <Badge tone="accent">Simulated</Badge></span>}
        topRight={<ThemeToggle />}
        sidebarFooter={<span className="ui-label"><Icon name="info" size={12} /> No car is connected.</span>}
      >
        <div ref={head} tabIndex={-1}>
          <PageHeader title={title} />
        </div>
        <div className="coder-tools">
          <SearchInput value={query} onChange={setQuery} placeholder="Search features" />
          <div className="coder-chips" role="group" aria-label="Show">
            {FILTERS.map(([id, label]) => <FilterChip key={id} label={label} active={filter === id} onClick={() => setFilter(id)} />)}
          </div>
          <Segmented size="sm" label="Card style" value={view} onChange={pickView} options={VIEWS} />
        </div>

        {faults && <Faults list={faults} info={list[0]!} onInfo={setInfo} />}
        {!searching && group === "battery" && <Battery />}
        {!searching && group === "backups" && <Backups items={store.list()} damaged={store.damaged} persisted={store.persisted()} onRestore={restore} />}

        {!faults && list.length > 0 && (
          <div className={view === "rows" ? "coder-list" : `coder-grid coder-${view}`}>
            {list.map((f) => (
              <Row key={f.id} f={f} value={shown[f.id]} was={f.id in edits ? car[f.id] : undefined} onChange={(v) => set(f.id, v)} onInfo={() => setInfo(f)} open={searching && f.status === "read"} />
            ))}
          </div>
        )}
        {searching && list.length === 0 && <Panel>Nothing matches.</Panel>}
      </Shell>

      {changed.length > 0 && !job && (
        <div className="coder-bar" role="region" aria-label="Pending changes">
          <strong aria-live="polite">{changed.length} {changed.length === 1 ? "change" : "changes"}</strong>
          <Button variant="tertiary" onClick={() => { setEdits({}); focusHead(); }}>Discard</Button>
          <Button variant="primary" onClick={review}>Apply</Button>
        </div>
      )}

      <Dialog
        open={info !== undefined}
        onClose={() => setInfo(undefined)}
        title={info?.name ?? ""}
      >
        {info && (
          <>
            <KeyValues
              cols={2}
              items={[
                ["Status", STATUS_LABEL[info.status]],
                ["Expected on a 320i (unverified)", info.fit],
                ["Usually in", info.module ? `${info.module} (low confidence)` : "Not known"],
                ...(info.parts ? [["Parts needed", info.parts] as const] : []),
                ...(info.reason ? [["Why not", info.reason] as const] : []),
              ]}
            />
            <p>{info.does}</p>
            {info.note && <p>{info.note}</p>}
            {info.legal && <Legal text={info.legal} />}
            <p className="ui-label">Not tried on a real car.</p>
          </>
        )}
      </Dialog>

      <Dialog
        open={job !== undefined}
        onClose={close}
        title={job?.title ?? ""}
        footer={
          job && !job.running ? (
            job.result?.status === "stopped" && job.result.reason === UNSAVED && job.result.backup ? (
              <>
                <Button variant="tertiary" onClick={close}>Cancel</Button>
                <Button variant="primary" icon="download" onClick={() => { download((job.result as { backup: Backup }).backup); void run(job, drop, true); }}>Download backup and continue</Button>
              </>
            ) : job.result ? (
              <Button variant="primary" onClick={close}>Close</Button>
            ) : (
              <>
                <Button variant="tertiary" onClick={close}>Cancel</Button>
                <Button variant="primary" onClick={() => void run(job, drop)}>Write to simulated car</Button>
              </>
            )
          ) : undefined
        }
      >
        {job && !job.running && !job.result && (
          <>
            <ul className="coder-changes">
              {Object.entries(job.changes).map(([id, v]) => (
                <li key={id}>
                  <b>{feature(id)?.name}</b>
                  {valueLabel(id, car[id]!)} {"→"} {valueLabel(id, v)}
                  {feature(id)?.legal && <Legal text={feature(id)!.legal!} />}
                </li>
              ))}
            </ul>
            <div className="coder-switch">
              <span>Test: simulate a dropped connection</span>
              <Toggle on={drop} onChange={setDrop} label="Simulate a dropped connection" />
            </div>
          </>
        )}
        {job && (job.running || job.result) && (
          <div ref={steps} tabIndex={-1} aria-live="polite">
            <ul className="coder-steps">
              {job.steps.map((s, i) => (
                <li key={s}>
                  {job.running && i === job.steps.length - 1 ? <span className="ui-spinner" aria-hidden /> : <Icon name={s === "restore" ? "refresh" : "check"} size={16} />}
                  {STEP_LABEL[s]}
                </li>
              ))}
            </ul>
            {job.result && (
              <div className={`coder-result ${job.result.status === "done" ? "ok" : ""}`.trim()}>
                <span className="coder-pulse"><Icon name={job.result.status === "done" || job.result.status === "unchanged" ? "check" : "alert"} size={28} /></span>
                <span>{RESULT_TEXT(job.result)}</span>
              </div>
            )}
          </div>
        )}
      </Dialog>
      <Toaster />
    </>
  );
}

function Legal({ text }: { text: string }) {
  return <p className="coder-legal"><Icon name="alert" size={14} /><span>{text}</span></p>;
}

function InfoButton({ name, onClick }: { name: string; onClick: () => void }) {
  return <IconButton icon="info" label={`About ${name}`} variant="plain" size={44} onClick={onClick} />;
}

function Row({ f, value, was, onChange, onInfo, open }: { f: Feature; value: number | undefined; was: number | undefined; onChange: (v: number) => void; onInfo: () => void; open: boolean }) {
  const c = f.control;
  return (
    <div className={`coder-row ${was !== undefined ? "changed" : ""}`.trim()}>
      <div className="coder-name">
        <h2>{f.name}</h2>
        {f.legal && <span className="coder-warn" title={f.legal}><Icon name="alert" size={14} /><span className="coder-sr">{f.legal}</span></span>}
        <InfoButton name={f.name} onClick={onInfo} />
      </div>
      {was !== undefined && <span className="coder-was">was {valueLabel(f.id, was)}</span>}
      {c && value !== undefined && c.kind !== "toggle" && (
        <Select
          label={f.name}
          value={String(value)}
          onChange={(v) => onChange(Number(v))}
          options={
            c.kind === "segmented"
              ? c.options.map(([v, l]) => [String(v), l] as const)
              : Array.from({ length: Math.floor((c.max - c.min) / c.step) + 1 }, (_, i) => [String(c.min + i * c.step), `${c.min + i * c.step}${c.unit}`] as const)
          }
        />
      )}
      {c?.kind === "toggle" && value !== undefined && <Toggle on={value === 1} onChange={(v) => onChange(v ? 1 : 0)} label={f.name} />}
      {f.status !== "sim" && <Badge>{STATUS_LABEL[f.status]}</Badge>}
      {open && <Button size="sm" href={`#${f.group}`}>Open</Button>}
    </div>
  );
}

function Faults({ list, info, onInfo }: { list: readonly SimFault[]; info: Feature; onInfo: (f: Feature) => void }) {
  return (
    <div className="coder-faults">
      <div className="coder-card-foot">
        <Badge>{STATUS_LABEL.read}</Badge>
        <InfoButton name={info.name} onClick={() => onInfo(info)} />
      </div>
      <div className="coder-list">
        {list.map((f) => (
          <details key={f.code} className="coder-fault">
            <summary><span className="coder-code">{f.code}</span>{f.text}</summary>
            {f.freeze ? <KeyValues cols={4} items={f.freeze} /> : <span className="ui-label">No saved values.</span>}
          </details>
        ))}
      </div>
    </div>
  );
}

function Battery() {
  const volts = new SimCar().volts();
  const pct = chargeEstimate(volts);
  return (
    <Panel title="Now">
      <Stat label="Voltage" value={`${volts.toFixed(1)} V`} />
      <Stat label="Charge (estimate)" value={`${pct}%`} />
      <Meter value={pct / 100} label="Estimated charge" />
    </Panel>
  );
}

function download(b: Backup) {
  const file = { type: "opendiag-simulated-backup", simulated: true, car: "2017 F30 320i (simulated)", ...b };
  const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `simulated-backup-${b.id}.json`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Backups({ items, damaged, persisted, onRestore }: { items: Backup[]; damaged: number; persisted: boolean; onRestore: (b: Backup) => void }) {
  return (
    <div className="coder-faults">
      {!persisted && <Panel>This browser is not saving. Backups last until you close the tab.</Panel>}
      {damaged > 0 && <Panel>Some saved backups were damaged and are not listed.</Panel>}
      {items.length === 0 && <Panel>No backups yet. One is made before every change.</Panel>}
      {items.length > 0 && (
        <div className="coder-list">
          {items.map((b) => (
            <div className="coder-row" key={b.id}>
              <div className="coder-name"><h2>{b.label}</h2></div>
              <span className="ui-label">{when(b.created)}</span>
              <Button size="sm" icon="download" onClick={() => download(b)}>JSON</Button>
              <Button size="sm" variant="primary" icon="refresh" onClick={() => onRestore(b)}>Restore</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
