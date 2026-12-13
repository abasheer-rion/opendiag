import { useEffect, useState } from "react";
import { Badge, Button, Icon, PageHeader, Panel, SearchInput, Segmented, Shell, Toaster, toast, type NavGroup } from "@opendiag/ui";
import { ThemeToggle } from "../components/ThemeToggle.tsx";
import { Battery } from "./Battery.tsx";
import { AddCar } from "./AddCar.tsx";
import { FEATURES, GROUPS, STATUS_LABEL, searchFeatures, type Feature, type GroupId } from "./catalogue.ts";
import { Documents } from "./Documents.tsx";
import { Overview } from "./Overview.tsx";
import { buildReport } from "./report.ts";
import { ReportPage } from "./ReportPage.tsx";
import { Service } from "./Service.tsx";
import { Settings } from "./Settings.tsx";
import { GARAGE_KEY, readGarage, writeGarage, type Garage, type Vehicle } from "./garage.ts";
import { Status } from "./Status.tsx";
import { Term } from "./Term.tsx";
import { carName } from "./vin.ts";
import { chassis } from "virtual:opendiag-data";

const SECTIONS = ["Car", "Faults", "Change", "Vault", "Account"] as const;
const NAV: NavGroup[] = SECTIONS.map((s) => ({
  id: s,
  ...(s === "Car" ? {} : { label: s }),
  items: GROUPS.filter((g) => g.section === s).map((g) => ({ id: g.id, label: g.label, icon: g.icon, href: `#${g.id}` })),
}));
/** Pages that show what was read from a car. */
const READINGS: readonly GroupId[] = ["engine", "info", "permanent", "pending", "battery"];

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

const storedGarage = (): Garage => {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(GARAGE_KEY);
  } catch {
    // Storage is off: start with no car.
  }
  return readGarage(raw, chassis.map((c) => c.code));
};

const ADD_HASH = "#add-car";
const groupFromHash = (): GroupId => GROUPS.find((g) => `#${g.id}` === window.location.hash)?.id ?? "overview";
export function Coder() {
  const [group, setGroup] = useState<GroupId>(groupFromHash);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<View>(storedView);
  const pickView = (v: View) => {
    setView(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // Not saved: the choice lasts until the tab closes.
    }
  };
  const [garage, setGarage] = useState(storedGarage);
  const [adding, setAdding] = useState(() => window.location.hash === ADD_HASH);
  const current = garage.cars.find((c) => c.id === garage.current);
  const keepGarage = (g: Garage) => {
    setGarage(g);
    try {
      window.localStorage.setItem(GARAGE_KEY, writeGarage(g));
    } catch {
      toast("This browser is not saving. The car lasts until the tab closes.");
    }
  };
  const addCar = (v: Vehicle) => {
    keepGarage(readGarage(writeGarage({ cars: [...garage.cars, v], current: v.id }), chassis.map((c) => c.code)));
    window.location.hash = "overview";
  };
  const removeCar = (id = garage.current) => {
    const gone = garage.cars.find((c) => c.id === id);
    if (!gone) return;
    keepGarage(readGarage(writeGarage({ cars: garage.cars.filter((c) => c.id !== id), current: garage.current }), chassis.map((c) => c.code)));
    toast(`${carName(gone)} removed`, { ms: 10_000, action: { label: "Undo", run: () => {
      // Only this car comes back: anything done since stays.
      let raw: string | null = null;
      try {
        raw = window.localStorage.getItem(GARAGE_KEY);
      } catch {
        // Storage is off.
      }
      const now = readGarage(raw, chassis.map((c) => c.code));
      if (!now.cars.some((c) => c.id === gone.id)) keepGarage({ cars: [...now.cars, gone], current: gone.id });
    } } });
  };
  useEffect(() => {
    const on = () => {
      setGroup(groupFromHash());
      setAdding(window.location.hash === ADD_HASH);
      setQuery("");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  const searching = query.trim() !== "";

  const title = searching ? "Results" : GROUPS.find((g) => g.id === group)!.label;
  const list = searching ? searchFeatures("all", query) : FEATURES.filter((f) => f.group === group);
  const reading = !searching && READINGS.includes(group);
  const overview = !searching && group === "overview";
  const vault = !searching && (group === "logs" || group === "report" || group === "documents" || group === "service" || group === "backups" || group === "settings");
  const cards = !reading && !vault && !overview && list.length > 0;
  // The word in the page title that has a card, if any.
  const titleTerm = searching ? undefined : reading ? list[0]?.id : group === "backups" ? "backup" : group === "documents" ? "vault" : group === "headlights" ? "retrofit" : undefined;

  return (
    <>
      <Shell
        brand={{ name: "OpenDiag", href: "/" }}
        workspace={<span className="ui-label">Web coder</span>}
        nav={NAV}
        activeId={group}
        onNavigate={(n) => {
          setQuery("");
          window.location.hash = n.id;
        }}
        topLeft={
          current ? (
            <span className="coder-car">
              <Term id="vin" className="bare coder-id" label={`${carName(current)}, ${current.vin ? `VIN ${current.vin}` : "VIN not added"}`} state={current.vin ?? "VIN not added"}>
                <b>{carName(current)}</b><span className="coder-dot" aria-hidden>·</span><span>{current.vin ? `VIN ${current.vin}` : "VIN not added"}</span>
              </Term>
            </span>
          ) : <span className="coder-car"><b>No car added</b></span>
        }
        topRight={<><Status /><ThemeToggle /></>}
        sidebarFooter={<span className="ui-label coder-link off">No car is connected.</span>}
      >
        {adding && <AddCar onDone={addCar} onCancel={() => { window.location.hash = "overview"; }} />}
        {!adding && (<>
        <div>
          {!overview && <PageHeader title={titleTerm ? <Term id={titleTerm}>{title}</Term> : title} />}
        </div>
        {!overview && !vault && !reading && (
          <div className="coder-tools">
            <SearchInput value={query} onChange={setQuery} placeholder="Search features" />
            {cards && <Segmented size="sm" label="Card style" value={view} onChange={pickView} options={VIEW_OPTIONS} />}
          </div>
        )}

        {overview && <Overview garage={garage} onPick={(id) => keepGarage({ ...garage, current: id })} onRemove={() => removeCar()} />}
        {!searching && group === "logs" && <Panel>No logs. Logging needs a connected car, and the website cannot connect to one yet.</Panel>}
        {!searching && group === "report" && (current ? <ReportPage report={buildReport(current)} /> : <Panel><a href={ADD_HASH}>Add your car</a> to make a report.</Panel>)}
        {!searching && group === "battery" ? <Battery key={garage.current} car={garage.current} /> : reading && <Panel>Not read yet. No car is connected.</Panel>}
        {!searching && group === "documents" && <Documents />}
        {!searching && group === "service" && <Service />}
        {!searching && group === "settings" && <Settings cars={garage.cars} onRemove={removeCar} />}
        {!searching && group === "backups" && <Panel>No backups. Nothing on a car has been changed.</Panel>}

        {cards && (
          <div className={view === "rows" ? "coder-list" : `coder-grid coder-${view}`}>
            {list.map((f) => <Row key={f.id} f={f} open={searching} />)}
          </div>
        )}
        {searching && list.length === 0 && <Panel>Nothing matches.</Panel>}
        </>)}
      </Shell>

      <Toaster />
    </>
  );
}

function Row({ f, open }: { f: Feature; open: boolean }) {
  return (
    <div className={`coder-row ${f.status === "hardware" ? "hardware" : ""}`.trim()}>
      <div className="coder-name">
        <h2><Term id={f.id}>{f.name}</Term></h2>
        {f.legal && <span className="coder-warn" title={f.legal}><Icon name="alert" size={14} /><span className="coder-sr">{f.legal}</span></span>}
      </div>
      {f.status === "hardware" ? <Term id="retrofit" className="bare"><Badge>{STATUS_LABEL[f.status]}</Badge></Term> : <Badge>{STATUS_LABEL[f.status]}</Badge>}
      {open && <Button size="sm" href={`#${f.group}`}>Open</Button>}
    </div>
  );
}
