import { Tile } from "@opendiag/ui";
import { QuickActions } from "../garage/QuickActions.tsx";
import { chassis } from "virtual:opendiag-data";
import type { Backup } from "../coding/backups.ts";
import { CarPhoto } from "../garage/CarPhoto.tsx";
import { stockValues, type Values } from "../coding/catalogue.ts";
import { chargeEstimate, ENGINE_MEMORY, INFO_MEMORY, PENDING } from "./faults.ts";
import { FaultTile, ServiceTile } from "../garage/ListTiles.tsx";
import { demoService } from "../garage/glance.ts";
import { SimCar } from "../coding/car.ts";
import { Recalls } from "../garage/Recalls.tsx";
import { FUELS, TUNES, type Vehicle } from "../garage/garage.ts";
import { usePrefs } from "../settings/prefs.ts";
import { formatDistance } from "../settings/units.ts";
import { isServiceKey, SIM_KM } from "../service/service.ts";
import { carName } from "../garage/vin.ts";

interface Detail {
  name: string;
  icon: string;
  value: string;
  href?: string;
}

export function DemoOverview({ vehicle: v, car, lastBackup }: { vehicle: Vehicle; car: Values; lastBackup: Backup | undefined }) {
  const { units, recalls } = usePrefs();
  const models = chassis.find((c) => c.code === v.code)?.models ?? [];
  const label = (list: readonly (readonly [string, string])[], id: string) => list.find(([k]) => k === id)![1];

  // The website cannot reach a car: readings exist for the demo car only, and are made up.
  const stock = stockValues();
  const changed = Object.keys(stock).filter((k) => !isServiceKey(k) && car[k] !== stock[k]).length;
  const faults = [...ENGINE_MEMORY, ...PENDING, ...INFO_MEMORY].map((f) => ({ key: f.code, code: f.code, text: f.text }));
  const volts = new SimCar().volts();
  const plugIn = v.fuel === "hybrid" || v.fuel === "electric";

  // Faults and service come first, then the rest.
  const tiles: Detail[] = [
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
        <FaultTile faults={faults} label="Last faults" href="#engine" />
        <ServiceTile rows={demoService(car)} />
        {tiles.map((t) => <Tile key={t.name} icon={t.icon} label={t.name} href={t.href}>{t.value}</Tile>)}
        <QuickActions />
      </div>
      {/* Last on the page: the list arrives late and grows, and nothing is below it to be pushed. */}
      {recalls && <Recalls model={v.model} series={models} year={v.year} />}
    </div>
  );
}
