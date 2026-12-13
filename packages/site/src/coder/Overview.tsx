import { Button, Select } from "@opendiag/ui";
import { chassis } from "virtual:opendiag-data";
import { DEFAULT_CODE } from "../lib/carphoto.ts";
import type { Backup } from "./backups.ts";
import { CarPhoto } from "./CarPhoto.tsx";
import { stockValues, type Values } from "./catalogue.ts";
import { chargeEstimate, ENGINE_MEMORY } from "./faults.ts";
import { SimCar } from "./car.ts";
import { Recalls } from "./Recalls.tsx";
import { DEMO, FUELS, TUNES, type Garage } from "./garage.ts";
import { isServiceKey, SERVICE_ITEMS, serviceState, SIM_KM } from "./service.ts";
import { carName } from "./vin.ts";

interface Detail {
  name: string;
  value: string;
  href?: string;
  warn?: boolean;
}

export function Overview({ garage, car, lastBackup, onPick, onRemove }: { garage: Garage; car: Values; lastBackup: Backup | undefined; onPick: (id: string) => void; onRemove: () => void }) {
  const v = garage.cars.find((c) => c.id === garage.current)!;
  const demo = v.id === DEMO.id;
  const models = chassis.find((c) => c.code === v.code)?.models ?? [];
  const label = (list: readonly (readonly [string, string])[], id: string) => list.find(([k]) => k === id)![1];

  // The website cannot reach a car: readings exist for the demo car only, and are made up.
  const stock = stockValues();
  const changed = Object.keys(stock).filter((k) => !isServiceKey(k) && car[k] !== stock[k]).length;
  const due = SERVICE_ITEMS.map((item) => ({ item, state: serviceState(item, car) })).sort((a, b) => rank(a.state.level) - rank(b.state.level))[0]!;
  const fault = ENGINE_MEMORY[0]!;
  const volts = new SimCar().volts();
  const read = (d: Detail): Detail => (demo ? d : { name: d.name, value: "Not read yet" });
  const plugIn = v.fuel === "hybrid" || v.fuel === "electric";

  // Beside the car: what needs attention. Under it: the rest.
  const key: Detail[] = [
    read({ name: "Last fault", value: `${fault.code} ${fault.text}`, href: "#engine", warn: true }),
    read({ name: "Service", value: `${due.item.name}: ${due.state.text}`, href: "#service", warn: due.state.level !== "ok" }),
    ...(plugIn ? [{ name: "High-voltage charge", value: "Connect to read" }] : []),
    read({ name: "12 V battery", value: `${volts.toFixed(1)} V · about ${chargeEstimate(volts)}%`, href: "#battery" }),
  ];
  const rest: Detail[] = [
    { name: "Engine software", value: v.tune === "unsure" ? "Not known" : label(TUNES, v.tune) },
    read({ name: "Car settings", value: changed ? `${changed} changed from stock` : "Stock", href: "#backups" }),
    read({ name: "Mileage", value: `${SIM_KM.toLocaleString("en-GB")} km` }),
    { name: "Fuel", value: label(FUELS, v.fuel) },
    { name: "Last backup", value: lastBackup ? new Date(lastBackup.created).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "None yet", href: "#backups" },
  ];
  const rows = (list: Detail[]) => (
    <dl className="coder-details">
      {list.map((d) => (
        <div key={d.name} className={d.warn && demo ? "warn" : ""}>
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
            <p>{v.code} · Not connected{demo ? " · Demo car" : ""}</p>
          </header>
          <div className="coder-links">
            <Button size="sm" variant={demo ? "primary" : "tertiary"} href="#add-car">{demo ? "Add your car" : "Add a car"}</Button>
            <Button size="sm" icon="chart" href="#logs">Log reader</Button>
            <Button size="sm" icon="report" href="#report">Export report</Button>
            {garage.cars.length > 1 && <Select label="Car" value={v.id} onChange={onPick} options={garage.cars.map((c) => [c.id, `${carName(c)} (${c.code})`] as const)} />}
          </div>
          <Recalls model={v.model} series={models} year={v.year} />
          {rows(key)}
        </div>
      </div>
      {rows(rest)}
      {v.code !== DEFAULT_CODE && <p className="ui-label">The coder features are modelled on the F30.</p>}
      <div className="coder-over-foot">
        <span className="ui-label">{demo ? "Made-up readings from a simulated car. Recalls are real." : "The website cannot connect to a car yet, so nothing has been read from yours."}</span>
        {!demo && <Button size="sm" variant="tertiary" icon="trash" onClick={onRemove}>Remove this car</Button>}
      </div>
    </div>
  );
}

const rank = (level: "ok" | "soon" | "overdue") => (level === "overdue" ? 0 : level === "soon" ? 1 : 2);
