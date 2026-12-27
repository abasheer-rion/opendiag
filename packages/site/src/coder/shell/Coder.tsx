import { useEffect, useState } from "react";
import { Sections } from "./Sections.tsx";
import { Badge, Bubble, Button, Icon, PageHeader, Panel, SearchInput, Segmented, Shell, Toaster, toast, type NavGroup } from "@opendiag/ui";
import { AppAccount } from "../../components/AppAccount.tsx";
import { Battery } from "../scan/Battery.tsx";
import { AddCar } from "../garage/AddCar.tsx";
import { Connect } from "../connect/Connect.tsx";
import { FEATURES, GROUPS, STATUS_LABEL, searchFeatures, type Feature, type GroupId } from "../coding/catalogue.ts";
import { Library } from "../library/Library.tsx";
import { entryDetail } from "../library/library.ts";
import { Documents } from "../records/Documents.tsx";
import { Overview } from "../garage/Overview.tsx";
import { buildReport } from "../report/report.ts";
import { ReportPage } from "../report/ReportPage.tsx";
import { AccountPage } from "../account/AccountPage.tsx";
import { withAccountCars } from "../account/cars.ts";
import { supabase } from "../account/client.ts";
import { readLink } from "../account/link.ts";
import { useAccount } from "../account/useAccount.ts";
import { realCar } from "../scan/car-ui.ts";
import { LastScan, SCAN_PAGES, ScanFaults } from "../scan/FromScan.tsx";
import { lastScan, scanDate } from "../scan/results.ts";
import { ScanPage } from "../scan/ScanPage.tsx";
import { Sensors } from "../scan/Sensors.tsx";
import { useCarState } from "../scan/useCarState.ts";
import { NeedCar } from "../garage/NeedCar.tsx";
import { Service } from "../service/Service.tsx";
import { Settings } from "../settings/Settings.tsx";
import { readPrefs, usePrefs } from "../settings/prefs.ts";
import { GARAGE_KEY, readGarage, writeGarage, type Garage, type Vehicle } from "../garage/garage.ts";
import { Status } from "../coding/Status.tsx";
import { Term } from "../coding/Term.tsx";
import { carName } from "../garage/vin.ts";
import { chassis } from "virtual:opendiag-data";
import { NotFound } from "./NotFound.tsx";
import { pageTitle, parseRoute, type AccountTab } from "./route.ts";
import { useRoute, useTitle } from "./useRoute.ts";

const SECTIONS = ["Car", "Faults", "Change", "Vault", "Learn", "Account"] as const;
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
const routeFromHash = () => parseRoute(window.location.hash, readPrefs().start);
export function Coder() {
  // First, so the page below opens on the account. The one-time code leaves the address bar as it is read.
  const [link, setLink] = useState(() => {
    const found = readLink(window.location.search);
    if (found) window.history.replaceState(null, "", `${window.location.pathname}#account`);
    return found;
  });
  const [route] = useRoute(routeFromHash, () => setQuery(""));
  /** The overview stands in while the address is not a page of its own. */
  const group: GroupId = GROUPS.find((g) => g.id === route.page)?.id ?? "overview";
  const [query, setQuery] = useState("");
  const prefs = usePrefs();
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
  const adding = route.page === "add-car";
  const connecting = route.page === "connect";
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
    const had = v.vin ? garage.cars.find((c) => c.vin === v.vin && account.ids.includes(c.id)) : undefined;
    if (had) {
      keepGarage({ ...garage, current: had.id });
      window.location.hash = "overview";
      return toast("That car is already on your account.");
    }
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
  // Onboarding opens the adapter itself, so the pages let go of it first.
  useEffect(() => {
    if (connecting) void realCar.disconnect();
  }, [connecting]);
  const car = useCarState(realCar);
  const last = lastScan(car.scans, current?.vin);

  const searching = query.trim() !== "";
  const needCar = <NeedCar added={!!current} registered={!!current && account.ids.includes(current.id)} />;

  const title = searching ? "Results" : GROUPS.find((g) => g.id === group)!.label;
  const scan = group === "scan" && route.part ? car.scans.find((r) => r.id === route.part) : undefined;
  useTitle(pageTitle(route, route.page === "scan" && route.part ? (scan ? `Scan of ${scanDate(scan)}` : "Not found") : route.page === "library" ? entryDetail(route.part) : undefined));
  const list = searching ? searchFeatures("all", query) : FEATURES.filter((f) => f.group === group);
  const missing = !searching && route.page === "missing";
  const reading = !searching && READINGS.includes(group);
  const overview = !searching && !missing && group === "overview";
  const vault = !searching && (group === "logs" || group === "report" || group === "documents" || group === "service" || group === "backups" || group === "settings" || group === "account" || group === "library");
  const carPage = !searching && (group === "scan" || group === "sensors");
  const cards = !reading && !vault && !overview && !carPage && list.length > 0;
  const pageIcon = searching ? "search" : GROUPS.find((g) => g.id === group)?.icon;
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
        topRight={<><Status car={car.link.status} /><AppAccount /></>}
        sidebarFooter={<a className="ui-label coder-link off" href={CONNECT_HASH}>Connect a car</a>}
      >
        {adding && <AddCar onDone={addCar} onCancel={() => { window.location.hash = "overview"; }} />}
        {connecting && <Connect cars={garage.cars} email={account.email} registered={account.ids} onSave={saveCar} onRegister={account.register} onDiscard={(id) => { const now = storedGarage(); keepGarage({ ...now, cars: now.cars.filter((c) => c.id !== id) }); }} onOpen={(id) => keepGarage({ ...storedGarage(), current: id })} />}
        {!adding && !connecting && (<>
        <div>
          {!overview && !missing && group !== "library" && <PageHeader icon={pageIcon} title={titleTerm ? <Term id={titleTerm}>{title}</Term> : title} />}
        </div>
        {!overview && !vault && !reading && !carPage && !missing && (
          <div className="coder-tools">
            <SearchInput value={query} onChange={setQuery} placeholder="Search features" />
            {cards && <Segmented size="sm" label="Card style" value={view} onChange={pickView} options={VIEW_OPTIONS} />}
          </div>
        )}

        {!searching && group === "scan" && <ScanPage source={realCar} code={current?.code} open={route.part} />}
        {!searching && group === "sensors" && <Sensors source={realCar} />}
        {overview && <Overview last={last} scans={car.scans} link={car.link.status} garage={garage} onPick={(id) => keepGarage({ ...garage, current: id })} onRemove={() => void removeCar()} />}
        {!searching && group === "logs" && needCar}
        {!searching && group === "report" && (current ? <ReportPage report={buildReport(current, undefined, prefs.cars[current.id])} /> : <Panel><a href={ADD_HASH}>Add your car</a> to make a report.</Panel>)}
        {!searching && group === "battery" ? <Battery key={garage.current} car={garage.current} /> : reading && (last && SCAN_PAGES.includes(group) ? <ScanFaults group={group} record={last} /> : needCar)}
        {!searching && group === "documents" && <Documents />}
        {!searching && group === "service" && <Service car={current} cars={garage.cars.length} scans={car.scans} />}
        {!searching && group === "account" && <AccountPage section={route.part as AccountTab | undefined} account={account} cars={garage.cars} link={link} onLinkDone={() => setLink(undefined)} onManage={(id) => keepGarage({ ...garage, current: id })} />}
        {!searching && group === "library" && <Library part={route.part} />}
        {!searching && group === "settings" && <Settings cars={garage.cars} current={garage.current} view={view} onView={pickView} />}
        {!searching && group === "backups" && <Panel>No backups. Nothing on a car has been changed.</Panel>}

        {missing && <NotFound />}

        {cards && <Sections list={list} view={view} withPage={searching} row={(f) => <Row key={f.id} f={f} open={searching} picked={!searching && f.id === route.part} />} />}
        {searching && list.length === 0 && <Panel>Nothing matches.</Panel>}
        </>)}
      </Shell>

      <Toaster />
    </>
  );
}

function Row({ f, open, picked }: { f: Feature; open: boolean; picked: boolean }) {
  return (
    <div id={`feature-${f.id}`} className={`coder-row ${f.status === "hardware" ? "hardware" : ""} ${picked ? "changed" : ""}`.replace(/\s+/g, " ").trim()}>
      <div className="coder-name">
        <Bubble icon={GROUPS.find((g) => g.id === f.group)?.icon ?? "car"} size="sm" />
        <h3><Term id={f.id}>{f.name}</Term></h3>
        {f.legal && <span className="coder-warn" title={f.legal}><Icon name="alert" size={14} /><span className="coder-sr">{f.legal}</span></span>}
      </div>
      {f.status === "hardware" ? <Term id="retrofit" className="bare"><Badge>{STATUS_LABEL[f.status]}</Badge></Term> : <Badge>{STATUS_LABEL[f.status]}</Badge>}
      {open && <Button size="sm" href={`#${f.group}/${f.id}`}>Open</Button>}
    </div>
  );
}
