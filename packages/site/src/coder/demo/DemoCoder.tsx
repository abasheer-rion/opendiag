import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sections } from "../shell/Sections.tsx";
import { Badge, Bubble, Button, Dialog, Icon, KeyValues, Meter, PageHeader, Panel, SearchInput, Segmented, Select, Shell, Stat, Toaster, Toggle, toast, type NavGroup } from "@opendiag/ui";
import { AppAccount } from "../../components/AppAccount.tsx";
import { } from "../settings/prefs.ts";
import { applyChanges, restoreChanges, STEP_LABEL, UNSAVED, type Result, type StepId } from "../coding/apply.ts";
import { BACKUPS_KEY, CAR_KEY, browserStorage, loadCar, openStore, saveCar, type Backup } from "../coding/backups.ts";
import { SimCar } from "../coding/car.ts";
import { FEATURES, GROUPS, STATUS_LABEL, changeLines, feature, searchFeatures, valueLabel, type Feature, type GroupId, type Values } from "../coding/catalogue.ts";
import { download } from "../../lib/download.ts";
import { chargeEstimate, inUnits, ENGINE_MEMORY, faultsCsv, INFO_MEMORY, PENDING, PERMANENT, type SimFault } from "./faults.ts";
import { Library } from "../library/Library.tsx";
import { entryDetail } from "../library/library.ts";
import { Logs } from "../logs/Logs.tsx";
import { DemoOverview } from "./DemoOverview.tsx";
import { demoReport } from "./report.ts";
import { demoCarSource } from "../scan/car-ui.ts";
import { LastScan, ScanFaults } from "../scan/FromScan.tsx";
import { lastScan, scanDate } from "../scan/results.ts";
import { NotFound } from "../shell/NotFound.tsx";
import { pageTitle, parseRoute } from "../shell/route.ts";
import { useRoute, useTitle } from "../shell/useRoute.ts";
import { ScanPage } from "../scan/ScanPage.tsx";
import { Sensors } from "../scan/Sensors.tsx";
import { useCarState } from "../scan/useCarState.ts";
import { ReportPage } from "../report/ReportPage.tsx";
import { DemoService } from "./DemoService.tsx";
import type { Vehicle } from "../garage/garage.ts";
import { isServiceKey, resetChanges, serviceItem, serviceState, type ServiceItem } from "../service/service.ts";
import { usePrefs } from "../settings/prefs.ts";
import { Status } from "../coding/Status.tsx";
import { Legal, Term } from "../coding/Term.tsx";
import { carName } from "../garage/vin.ts";
import { BATTERY_WORD, batteryHealth } from "../../../../core/src/battery.ts";

/** The real vault and settings belong to the owner, not to a pretend car. */
const DEMO_GROUPS = GROUPS.filter((g) => g.id !== "documents" && g.id !== "settings" && g.id !== "account");
const SECTIONS = ["Car", "Faults", "Change", "Vault", "Learn"] as const;
const NAV: NavGroup[] = SECTIONS.map((s) => ({
  id: s,
  ...(s === "Car" ? {} : { label: s }),
  items: DEMO_GROUPS.filter((g) => g.section === s).map((g) => ({ id: g.id, label: g.label, icon: g.icon, href: `#${g.id}` })),
}));
const FAULT_LISTS: Partial<Record<GroupId, readonly SimFault[]>> = { engine: ENGINE_MEMORY, info: INFO_MEMORY, permanent: PERMANENT, pending: PENDING };

const VIEWS = [["cards", "Cards", "cards"], ["rows", "Rows", "rows"], ["compact", "Compact", "dense"]] as const;
type View = (typeof VIEWS)[number][0];
const VIEW_OPTIONS = VIEWS.map(([id, name, icon]) => [id, <span key={id} title={name}><Icon name={icon} size={16} /><span className="coder-sr">{name}</span></span>] as const);
const VIEW_KEY = "opendiag.coder.view";
const storedView = (): View => {
  try {
    const v = window.localStorage.getItem(VIEW_KEY);
    return VIEWS.find(([id]) => id === v)?.[0] ?? "cards";
  } catch {
    return "cards";
  }
};

const routeFromHash = () => parseRoute(window.location.hash, "overview", DEMO_GROUPS);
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
    case "done": return "Done on the simulated car. Read back and matching.";
    case "unchanged": return "Already set that way.";
    case "stopped": return `Nothing was changed. ${r.reason}`;
    case "restored": return `${r.reason} Your old values were put back.`;
    case "not-restored": return `${r.reason} The old values could not be put back. Restore the backup from Backups.`;
  }
};

export function DemoCoder({ vehicle: current, onExit }: { vehicle: Vehicle; onExit: () => void }) {
  const { units } = usePrefs();
  const kv = useRef(browserStorage());
  const [store] = useState(() => openStore(kv.current));
  const [car, setCar] = useState<Record<string, number>>(() => loadCar(kv.current));
  const [edits, setEdits] = useState<Record<string, number>>({});
  const [query, setQuery] = useState("");
  const [route] = useRoute(routeFromHash, () => setQuery(""));
  const group: GroupId = DEMO_GROUPS.find((g) => g.id === route.page)?.id ?? "overview";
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

  const shown = useMemo<Values>(() => ({ ...car, ...edits }), [car, edits]);
  const changed = Object.entries(edits);
  const searching = query.trim() !== "";
  const source = demoCarSource();
  const scanned = useCarState(source);
  const last = lastScan(scanned.scans);
  useEffect(() => () => void source.disconnect(), [source]);
  const carPage = !searching && (group === "scan" || group === "sensors");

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
      // A service reset leaves pending settings changes alone.
      if ((result.status === "done" || result.status === "unchanged") && !Object.keys(j.changes).every(isServiceKey)) setEdits({});
      setJob((x) => x && { ...x, running: false, result });
    };
    // One tab writes at a time, where the browser can arrange it.
    await (navigator.locks ? navigator.locks.request("opendiag.coder", apply) : apply());
  };

  const reset = (item: ServiceItem) => {
    const changes = resetChanges(item.id);
    if (Object.entries(changes).every(([id, v]) => car[id] === v)) return toast("Already reset today.");
    setDrop(false);
    setJob({ title: `Reset ${item.name}`, changes, label: `Before ${item.name} reset`, steps: [], running: false });
  };

  const restore = (b: Backup) => {
    const changes = restoreChanges(car, b);
    if (Object.keys(changes).length === 0) return toast("Already set that way.");
    setDrop(false);
    setJob({ title: "Restore backup", changes, label: "Before restore", steps: [], running: false });
  };

  const close = useCallback(() => setJob((j) => (j?.running ? j : undefined)), []);
  const title = searching ? "Results" : GROUPS.find((g) => g.id === group)?.label ?? "";
  const scan = group === "scan" && route.part ? scanned.scans.find((r) => r.id === route.part) : undefined;
  useTitle(pageTitle(route, route.page === "scan" && route.part ? (scan ? `Scan of ${scanDate(scan)}` : "Not found") : route.page === "library" ? entryDetail(route.part) : undefined, "OpenDiag demo"));
  const list = searching ? searchFeatures("all", query) : FEATURES.filter((f) => f.group === group);
  const missing = !searching && route.page === "missing";
  const faults = searching ? undefined : FAULT_LISTS[group];
  const overview = !searching && !missing && group === "overview";
  const vault = !searching && (group === "logs" || group === "report" || group === "service" || group === "backups" || group === "library");
  const cards = !faults && !vault && !overview && !carPage && list.length > 0;
  const pageIcon = searching ? "search" : GROUPS.find((g) => g.id === group)?.icon;
  // The word in the page title that has a card, if any.
  const titleTerm = searching ? undefined : faults ? list[0]?.id : group === "backups" ? "backup" : group === "headlights" ? "retrofit" : undefined;

  return (
    <>
      <Shell
        brand={{ name: "OpenDiag", href: "/" }}
        workspace={<span className="ui-label">Demo</span>}
        nav={NAV}
        activeId={group}
        onNavigate={(n) => {
          setQuery("");
          window.location.hash = n.id;
        }}
        topLeft={
          <span className="coder-car">
            <Term id="vin" className="bare coder-id" label={`${carName(current)}, demo car`} state={current.vin ?? "VIN not added"}>
              <b>{carName(current)}</b><span className="coder-dot" aria-hidden>·</span><span>{current.vin ? `VIN ${current.vin}` : "VIN not added"}</span>
            </Term>
            <Badge tone="accent">Demo</Badge>
          </span>
        }
        topRight={<><Status car={scanned.link.status} /><AppAccount /></>}
        sidebarFooter={<Button size="sm" variant="tertiary" onClick={onExit}>Exit demo</Button>}
      >
        <div ref={head} tabIndex={-1}>
          {!overview && !missing && group !== "library" && <PageHeader icon={pageIcon} title={titleTerm ? <Term id={titleTerm}>{title}</Term> : title} actions={<><Badge tone="accent">Demo</Badge><Button size="sm" variant="tertiary" onClick={onExit}>Exit demo</Button></>} />}
        </div>
        {!overview && !vault && !carPage && !missing && (
          <div className="coder-tools">
            <SearchInput value={query} onChange={setQuery} placeholder="Search features" />
            {cards && <Segmented size="sm" label="Card style" value={view} onChange={pickView} options={VIEW_OPTIONS} />}
          </div>
        )}

        {!searching && group === "scan" && <ScanPage source={source} code={current.code} open={route.part} />}
        {!searching && group === "sensors" && <Sensors source={source} />}
        {overview && last && <LastScan record={last} />}
        {overview && <DemoOverview vehicle={current} car={car} lastBackup={store.list()[0]} />}
        {!searching && group === "logs" && <Logs />}
        {!searching && group === "report" && <ReportPage report={demoReport(current, car, store.list(), new SimCar().volts(), undefined, units)} />}
        {faults && (last ? <ScanFaults group={group} record={last} /> : <Faults id={group} name={title} list={faults} />)}
        {!searching && group === "battery" && <Battery />}
        {!searching && group === "service" && <DemoService car={car} onReset={reset} />}
        {!searching && group === "library" && <Library part={route.part} demo actions={<Badge tone="accent">Demo</Badge>} />}
        {!searching && group === "backups" && <Backups items={store.list()} damaged={store.damaged} persisted={store.persisted()} onRestore={restore} />}

        {missing && <NotFound />}

        {cards && (
          <Sections list={list} view={view} withPage={searching} row={(f) => (
            <Row key={f.id} f={f} value={shown[f.id]} was={f.id in edits ? car[f.id] : undefined} onChange={(v) => set(f.id, v)} open={searching && f.status === "read"} picked={!searching && f.id === route.part} />
          )} />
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
        open={job !== undefined}
        onClose={close}
        title={job?.title ?? ""}
        footer={
          job && !job.running ? (
            job.result?.status === "stopped" && job.result.reason === UNSAVED && job.result.backup ? (
              <>
                <Button variant="tertiary" onClick={close}>Cancel</Button>
                <Button variant="primary" icon="download" onClick={() => { saveBackup((job.result as { backup: Backup }).backup); void run(job, drop, true); }}>Download backup and continue</Button>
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
              {changeLines(car, job.changes).map((line) => {
                const item = serviceItem(line.id);
                return item ? { ...line, from: serviceState(item, car, undefined, units).text, to: serviceState(item, { ...car, ...job.changes }, undefined, units).text } : line;
              }).map((l) => (
                <li key={l.id}>
                  <b><Term id={l.id}>{l.name}</Term></b>
                  {l.from} {"→"} {l.to}
                  {feature(l.id)?.legal && <Legal text={feature(l.id)!.legal!} />}
                </li>
              ))}
            </ul>
            {Object.keys(job.changes).some(isServiceKey) && <p className="ui-label">Simulated reset only. A real car's service counters cannot be reset yet.</p>}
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
                <li key={s} className={s === "restore" ? "warn" : "ok"}>
                  {job.running && i === job.steps.length - 1 ? <span className="ui-spinner" aria-hidden /> : <Icon name={s === "restore" ? "refresh" : "check"} size={16} />}
                  {STEP_LABEL[s]}
                </li>
              ))}
            </ul>
            {job.result && (
              <div className={`coder-result ${job.result.status === "done" ? "ok pulse" : job.result.status === "unchanged" ? "ok" : job.result.status === "not-restored" ? "bad" : "warn"}`}>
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

function Row({ f, value, was, onChange, open, picked }: { f: Feature; value: number | undefined; was: number | undefined; onChange: (v: number) => void; open: boolean; picked: boolean }) {
  const c = f.control;
  return (
    <div id={`feature-${f.id}`} className={`coder-row ${was !== undefined || picked ? "changed" : ""} ${f.status === "hardware" ? "hardware" : ""}`.trim()}>
      <div className="coder-name">
        <Bubble icon={GROUPS.find((g) => g.id === f.group)?.icon ?? "car"} size="sm" />
        <h3><Term id={f.id}>{f.name}</Term></h3>
        {f.legal && <span className="coder-warn" title={f.legal}><Icon name="alert" size={14} /><span className="coder-sr">{f.legal}</span></span>}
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
      {f.status === "hardware" ? <Term id="retrofit" className="bare"><Badge>{STATUS_LABEL[f.status]}</Badge></Term> : f.status !== "sim" && <Badge>{STATUS_LABEL[f.status]}</Badge>}
      {open && <Button size="sm" href={`#${f.group}/${f.id}`}>Open</Button>}
    </div>
  );
}

function Faults({ id, name, list: stored }: { id: string; name: string; list: readonly SimFault[] }) {
  const list = inUnits(stored, usePrefs().units);
  return (
    <div className="coder-faults">
      <div className="coder-card-foot">
        <Badge>{STATUS_LABEL.read}</Badge>
        <Button size="sm" onClick={() => download(`simulated-faults-${id}.csv`, faultsCsv(name, list), "text/csv")}>Export CSV</Button>
      </div>
      <div className="coder-list">
        {list.map((f) => (
          <details key={f.code} className="coder-fault">
            <summary><Bubble icon="engine" size="sm" /><span className="coder-code">{f.code}</span>{f.text}</summary>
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
    <Panel icon="battery" title="Now">
      <Stat label="Voltage" value={`${volts.toFixed(1)} V`} />
      <Stat label="Charge (estimate)" value={`${pct}%`} />
      <p className={`coder-health ${batteryHealth(volts, false)}`}>{BATTERY_WORD[batteryHealth(volts, false)]}</p>
      <Meter value={pct / 100} label="Estimated charge" />
    </Panel>
  );
}

function saveBackup(b: Backup) {
  const file = { type: "opendiag-simulated-backup", simulated: true, car: "demo car (simulated)", ...b };
  download(`simulated-backup-${b.id}.json`, JSON.stringify(file, null, 2), "application/json");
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
              <div className="coder-name"><Bubble icon="backup" size="sm" /><h2>{b.label}</h2></div>
              <span className="ui-label">{when(b.created)}</span>
              <Button size="sm" icon="download" onClick={() => saveBackup(b)}>JSON</Button>
              <Button size="sm" variant="primary" icon="refresh" onClick={() => onRestore(b)}>Restore</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
