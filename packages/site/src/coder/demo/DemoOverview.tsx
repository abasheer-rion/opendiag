import { Button, Select } from "@opendiag/ui";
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

  // Beside the car: what needs attention. Under it: the rest.
  const key: Detail[] = [
    { name: "Last fault", value: `${fault.code} ${fault.text}`, href: "#engine", warn: true },
    { name: "Service", value: `${due.item.name}: ${due.state.text}`, href: "#service", warn: due.state.level !== "ok" },
    ...(plugIn ? [{ name: "High-voltage charge", value: "Connect to read" }] : []),
    { name: "12 V battery", value: `${volts.toFixed(1)} V · about ${chargeEstimate(volts)}%`, href: "#battery" },
  ];
  const rest: Detail[] = [
    { name: "Engine software", value: v.tune === "unsure" ? "Not known" : label(TUNES, v.tune) },
    { name: "Car settings", value: changed ? `${changed} changed from stock` : "Stock", href: "#backups" },
    { name: "Mileage", value: formatDistance(SIM_KM, units) },
    { name: "Fuel", value: label(FUELS, v.fuel) },
    { name: "Last backup", value: lastBackup ? new Date(lastBackup.created).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "None yet", href: "#backups" },
  ];
  const rows = (list: Detail[]) => (
    <dl className="coder-details">
      {list.map((d) => (
        <div key={d.name} className={d.warn ? "warn" : ""}>
          <dt>{d.name}</dt>
          <dd>{d.href ? <a href={d.href}>{d.value}</a> : d.value}</dd>
        </div>
      ))}
    </dl>
  );

  return (
    <div className="coder-over">
      <div className="coder-split">
        <div className="coder-car-side" onDoubleClick={() => { window.location.hash = "logs"; }}>
          <CarPhoto key={v.code} code={v.code} models={models} />
        </div>
        <div className="coder-info">
          <header className="coder-hero">
            <h1>{carName(v)}</h1>
            <p>{v.code} · Demo car</p>
          </header>
          <div className="coder-links">
            <Button size="sm" icon="chart" href="#logs">Log reader</Button>
            <Button size="sm" icon="report" href="#report">Export report</Button>
          </div>
          {recalls && <Recalls model={v.model} series={models} year={v.year} />}
          {rows(key)}
        </div>
      </div>
      {rows(rest)}
      {v.code !== DEFAULT_CODE && <p className="ui-label">The coder features are modelled on the F30.</p>}
      <p className="ui-label">Made-up readings.{recalls && " Recalls are real."}</p>
    </div>
  );
}

const rank = (level: "ok" | "soon" | "overdue") => (level === "overdue" ? 0 : level === "soon" ? 1 : 2);
