import { useEffect, useState } from "react";
import { Badge, Button, Icon, PageHeader, Panel, SearchInput, Segmented, Shell, Toaster, toast, type NavGroup } from "@opendiag/ui";
import { ThemeToggle } from "../components/ThemeToggle.tsx";
import { Battery } from "./Battery.tsx";
import { AddCar } from "./AddCar.tsx";
import { Connect } from "./connect/Connect.tsx";
import { FEATURES, GROUPS, STATUS_LABEL, searchFeatures, type Feature, type GroupId } from "./catalogue.ts";
import { Documents } from "./Documents.tsx";
import { Overview } from "./Overview.tsx";
import { buildReport } from "./report.ts";
import { ReportPage } from "./ReportPage.tsx";
import { AccountPage } from "./account/AccountPage.tsx";
import { withAccountCars } from "./account/cars.ts";
import { supabase } from "./account/client.ts";
import { readLink } from "./account/link.ts";
import { useAccount } from "./account/useAccount.ts";
import { realCar } from "./car-ui.ts";
import { LastScan, SCAN_PAGES, ScanFaults } from "./FromScan.tsx";
import { lastScan } from "./results.ts";
import { ScanPage } from "./ScanPage.tsx";
import { Sensors } from "./Sensors.tsx";
import { useCarState } from "./useCarState.ts";
import { NeedCar } from "./NeedCar.tsx";
import { Service } from "./Service.tsx";
import { Settings } from "./Settings.tsx";
import { readPrefs, setPrefs, usePrefs, useThemePicks } from "./prefs.ts";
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
const CONNECT_HASH = "#connect";
/** With no address after the #, the page picked in Settings. */
const groupFromHash = (): GroupId => GROUPS.find((g) => `#${g.id}` === (window.location.hash || `#${readPrefs().start}`))?.id ?? "overview";
export function Coder() {
  // First, so the page below opens on the account. The one-time code leaves the address bar as it is read.
  const [link, setLink] = useState(() => {
    const found = readLink(window.location.search);
    if (found) window.history.replaceState(null, "", `${window.location.pathname}#account`);
    return found;
  });
  const [group, setGroup] = useState<GroupId>(groupFromHash);
  const [query, setQuery] = useState("");
  const prefs = usePrefs();
  const themePicks = useThemePicks();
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
  const [connecting, setConnecting] = useState(() => window.location.hash === CONNECT_HASH);
  const current = garage.cars.find((c) => c.id === garage.current);
  const keepGarage = (g: Garage) => {
    setGarage(g);
    try {
      window.localStorage.setItem(GARAGE_KEY, writeGarage(g));
    } catch {
      toast("This browser is not saving. The car lasts until the tab closes.");
    }
  };
  // Another tab signing out or removing a car is picked up here, so this one cannot write it back.
  useEffect(() => {
    const on = (e: StorageEvent) => {
      if (e.key === GARAGE_KEY || e.key === null) setGarage(storedGarage());
    };
    window.addEventListener("storage", on);
    return () => window.removeEventListener("storage", on);
  }, []);
  const account = useAccount((was, cars) => {
    keepGarage(withAccountCars(storedGarage(), was, cars, chassis.map((c) => c.code)));
  });
  const addCar = (v: Vehicle) => {
    keepGarage(readGarage(writeGarage({ cars: [...garage.cars, v], current: v.id }), chassis.map((c) => c.code)));
    window.location.hash = "overview";
  };
  /** Saves a car without leaving the page. One with the same id is replaced. */
  const saveCar = (v: Vehicle) => keepGarage(readGarage(writeGarage({ cars: [...garage.cars.filter((c) => c.id !== v.id), v], current: v.id }), chassis.map((c) => c.code)));
  const removeCar = async (id = garage.current) => {
    const gone = garage.cars.find((c) => c.id === id);
    if (!gone) return;
    const registered = account.ids.includes(id);
    const who = registered ? (await supabase.auth.getSession()).data.session?.user.id : undefined;
    // Off the account first: otherwise it would only come back on the next load.
    if (registered && !(await account.unregister(id))) return toast("Could not take it off your account. Try again when online.");
    const left = storedGarage();
    keepGarage(readGarage(writeGarage({ cars: left.cars.filter((c) => c.id !== id), current: left.current }), chassis.map((c) => c.code)));
    toast(`${carName(gone)} removed`, { ms: 10_000, action: { label: "Undo", run: async () => {
      // A registered car returns only to the account it came from, never to a signed-out browser.
      if (registered && (await supabase.auth.getSession()).data.session?.user.id !== who) return toast("Sign in again to bring that car back.");
      // Only this car comes back: anything done since stays.
      let raw: string | null = null;
      try {
        raw = window.localStorage.getItem(GARAGE_KEY);
      } catch {
        // Storage is off.
      }
      const now = readGarage(raw, chassis.map((c) => c.code));
      if (!now.cars.some((c) => c.id === gone.id)) keepGarage({ cars: [...now.cars, gone], current: gone.id });
      if (registered) void account.register(gone);
    } } });
  };
  useEffect(() => {
    const on = () => {
      setGroup(groupFromHash());
      setAdding(window.location.hash === ADD_HASH);
      setConnecting(window.location.hash === CONNECT_HASH);
      setQuery("");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);

  // Onboarding opens the adapter itself, so the pages let go of it first.
  useEffect(() => {
    if (connecting) void realCar.disconnect();
  }, [connecting]);
  const car = useCarState(realCar);
  const last = lastScan(car.scans, current?.vin);

  const searching = query.trim() !== "";
  const needCar = <NeedCar added={!!current} registered={!!current && account.ids.includes(current.id)} />;

  const title = searching ? "Results" : GROUPS.find((g) => g.id === group)!.label;
  const list = searching ? searchFeatures("all", query) : FEATURES.filter((f) => f.group === group);
  const reading = !searching && READINGS.includes(group);
  const overview = !searching && group === "overview";
  const vault = !searching && (group === "logs" || group === "report" || group === "documents" || group === "service" || group === "backups" || group === "settings" || group === "account");
  const carPage = !searching && (group === "scan" || group === "sensors");
  const cards = !reading && !vault && !overview && !carPage && list.length > 0;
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
        topRight={<><Status car={car.link.status} /><ThemeToggle key={themePicks} onPick={() => setPrefs({ systemTheme: undefined })} /></>}
        sidebarFooter={<a className="ui-label coder-link off" href={CONNECT_HASH}>Connect a car</a>}
      >
        {adding && <AddCar onDone={addCar} onCancel={() => { window.location.hash = "overview"; }} />}
        {connecting && <Connect cars={garage.cars} email={account.email} registered={account.ids} onSave={saveCar} onRegister={account.register} />}
        {!adding && !connecting && (<>
        <div>
          {!overview && <PageHeader title={titleTerm ? <Term id={titleTerm}>{title}</Term> : title} />}
        </div>
        {!overview && !vault && !reading && !carPage && (
          <div className="coder-tools">
            <SearchInput value={query} onChange={setQuery} placeholder="Search features" />
            {cards && <Segmented size="sm" label="Card style" value={view} onChange={pickView} options={VIEW_OPTIONS} />}
          </div>
        )}

        {!searching && group === "scan" && <ScanPage source={realCar} code={current?.code} />}
        {!searching && group === "sensors" && <Sensors source={realCar} />}
        {overview && <Overview last={last} link={car.link.status} garage={garage} onPick={(id) => keepGarage({ ...garage, current: id })} onRemove={() => void removeCar()} />}
        {!searching && group === "logs" && needCar}
        {!searching && group === "report" && (current ? <ReportPage report={buildReport(current, undefined, prefs.cars[current.id])} /> : <Panel><a href={ADD_HASH}>Add your car</a> to make a report.</Panel>)}
        {!searching && group === "battery" ? <Battery key={garage.current} car={garage.current} /> : reading && (last && SCAN_PAGES.includes(group) ? <ScanFaults group={group} record={last} /> : needCar)}
        {!searching && group === "documents" && <Documents />}
        {!searching && group === "service" && <Service />}
        {!searching && group === "account" && <AccountPage account={account} cars={garage.cars} link={link} onLinkDone={() => setLink(undefined)} onManage={(id) => keepGarage({ ...garage, current: id })} />}
        {!searching && group === "settings" && <Settings cars={garage.cars} current={garage.current} view={view} onView={pickView} />}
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
