import { Tile } from "@opendiag/ui";
import { QuickActions } from "../garage/QuickActions.tsx";
import { chassis } from "virtual:opendiag-data";
import { DEFAULT_CODE } from "../../lib/carphoto.ts";
import type { Backup } from "../coding/backups.ts";
import { CarPhoto } from "../garage/CarPhoto.tsx";
import { stockValues, type Values } from "../coding/catalogue.ts";
import { chargeEstimate, ENGINE_MEMORY } from "./faults.ts";
import { SimCar } from "../coding/car.ts";
import { Recalls } from "../garage/Recalls.tsx";
import { FUELS, TUNES, type Vehicle } from "../garage/garage.ts";
import { usePrefs } from "../settings/prefs.ts";
import { formatDistance } from "../settings/units.ts";
import { isServiceKey, SERVICE_ITEMS, serviceState, SIM_KM } from "../service/service.ts";
import { carName } from "../garage/vin.ts";

interface Detail {
  name: string;
  icon: string;
  wide?: boolean;
  value: string;
  href?: string;
  warn?: boolean;
}

export function DemoOverview({ vehicle: v, car, lastBackup }: { vehicle: Vehicle; car: Values; lastBackup: Backup | undefined }) {
  const { units, recalls } = usePrefs();
  const models = chassis.find((c) => c.code === v.code)?.models ?? [];
  const label = (list: readonly (readonly [string, string])[], id: string) => list.find(([k]) => k === id)![1];

  // The website cannot reach a car: readings exist for the demo car only, and are made up.
  const stock = stockValues();
  const changed = Object.keys(stock).filter((k) => !isServiceKey(k) && car[k] !== stock[k]).length;
  const due = SERVICE_ITEMS.map((item) => ({ item, state: serviceState(item, car, undefined, units) })).sort((a, b) => rank(a.state.level) - rank(b.state.level))[0]!;
  const fault = ENGINE_MEMORY[0]!;
  const volts = new SimCar().volts();
  const plugIn = v.fuel === "hybrid" || v.fuel === "electric";

  // What needs attention first, then the rest.
  const tiles: Detail[] = [
    { name: "Last fault", icon: "engine", wide: true, value: `${fault.code} ${fault.text}`, href: "#engine", warn: true },
    { name: "Service", icon: "calendar", wide: true, value: `${due.item.name}: ${due.state.text}`, href: "#service", warn: due.state.level !== "ok" },
    ...(plugIn ? [{ name: "High-voltage charge", icon: "bolt", value: "Connect to read" }] : []),
    { name: "12 V battery", icon: "battery", value: `${volts.toFixed(1)} V · about ${chargeEstimate(volts)}%`, href: "#battery" },
    { name: "Mileage", icon: "road", value: formatDistance(SIM_KM, units) },
    { name: "Fuel", icon: "fuel", value: label(FUELS, v.fuel) },
    { name: "Engine software", icon: "chip", value: v.tune === "unsure" ? "Not known" : label(TUNES, v.tune) },
    { name: "Car settings", icon: "sliders", value: changed ? `${changed} changed from stock` : "Stock", href: "#backups" },
    { name: "Last backup", icon: "backup", value: lastBackup ? new Date(lastBackup.created).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "None yet", href: "#backups" },
  ];

  return (
    <div className="coder-over">
      <div className="coder-bento">
        <section className="coder-over-hero" aria-label="Car" onDoubleClick={() => { window.location.hash = "logs"; }}>
          <header className="coder-hero">
            <h1>{carName(v)}</h1>
            <p>{v.code} · Demo car</p>
          </header>
          <CarPhoto key={v.code} code={v.code} models={models} />
        </section>
        {tiles.map((t) => <Tile key={t.name} icon={t.icon} label={t.name} href={t.href} warn={t.warn} wide={t.wide}>{t.value}</Tile>)}
        <QuickActions />
      </div>
      {v.code !== DEFAULT_CODE && <p className="ui-label">The coder features are modelled on the F30.</p>}
      <p className="ui-label">Made-up readings.{recalls && " Recalls are real."}</p>
      {/* Last on the page: the list arrives late and grows, and nothing is below it to be pushed. */}
      {recalls && <Recalls model={v.model} series={models} year={v.year} />}
    </div>
  );
}

const rank = (level: "ok" | "soon" | "overdue") => (level === "overdue" ? 0 : level === "soon" ? 1 : 2);
