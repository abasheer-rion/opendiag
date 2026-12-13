import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, Dialog, Panel, Segmented, Select, Toggle, getTheme, toast } from "@opendiag/ui";
import { About } from "./About.tsx";
import { SETTINGS_SECTIONS, type SettingsSection } from "../shell/route.ts";
import { supabase } from "../account/client.ts";
import { vaultDb } from "../records/db.ts";
import { eraseDevice, exportDevice } from "./device.ts";
import { download } from "../../lib/download.ts";
import type { Vehicle } from "../garage/garage.ts";
import { applyMotion, chooseTheme, engineComputers, headUnits, NOT_SURE, setPrefs, STARTS, themeChoice, usePrefs, type CarNote } from "./prefs.ts";
import type { Units } from "./units.ts";
import { localDate } from "../records/vault.ts";
import { carName } from "../garage/vin.ts";

export const CARD_STYLES = [["cards", "Cards"], ["rows", "Rows"], ["compact", "Compact"]] as const;
export type CardStyle = (typeof CARD_STYLES)[number][0];

/** The header has its own theme button, so the page watches what is actually applied. */
const watchTheme = (fn: () => void) => {
  const o = new MutationObserver(fn);
  o.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => o.disconnect();
};

/** Each section's title is its own link. */
const heading = (id: SettingsSection) => <a className="set-link" href={`#settings/${id}`}>{SETTINGS_SECTIONS.find(([s]) => s === id)![1]}</a>;

function Item({ label, note, children }: { label: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="set-row">
      <div className="set-text">
        <span className="set-label">{label}</span>
        {note && <span className="ui-label">{note}</span>}
      </div>
      {children}
    </div>
  );
}

export function Settings({ cars, current, view, onView }: { cars: readonly Vehicle[]; current: string; view: CardStyle; onView: (v: CardStyle) => void }) {
  const prefs = usePrefs();
  const theme = useSyncExternalStore(watchTheme, getTheme);
  const units = (patch: Partial<Units>) => setPrefs({ units: { ...prefs.units, ...patch } });

  return (
    <div className="coder-stack set">
      <div id="set-units">
      <Panel title={heading("units")}>
        <Item label="Distance and speed">
          <Segmented label="Distance and speed" value={prefs.units.distance} onChange={(distance) => units({ distance })} options={[["km", "km"], ["mi", "miles"]]} />
        </Item>
        <Item label="Temperature">
          <Segmented label="Temperature" value={prefs.units.temp} onChange={(temp) => units({ temp })} options={[["C", "°C"], ["F", "°F"]]} />
        </Item>
        <Item label="Pressure">
          <Segmented label="Pressure" value={prefs.units.pressure} onChange={(pressure) => units({ pressure })} options={[["bar", "bar"], ["psi", "psi"], ["kPa", "kPa"]]} />
        </Item>
      </Panel>
      </div>

      <div id="set-your-car"><YourCar cars={cars} current={current} /></div>

      <div id="set-appearance">
      <Panel title={heading("appearance")}>
        <Item label="Theme">
          <Segmented label="Theme" value={themeChoice(prefs, theme)} onChange={chooseTheme} options={[["system", "System"], ["light", "Light"], ["dark", "Dark"]]} />
        </Item>
        <Item label="Reduce motion" note="Turns off animations. Your device's own setting is followed too.">
          <Toggle label="Reduce motion" on={prefs.reduceMotion} onChange={(reduceMotion) => { setPrefs({ reduceMotion }); applyMotion(reduceMotion); }} />
        </Item>
      </Panel>
      </div>

      <div id="set-pages">
      <Panel title={heading("pages")}>
        <Item label="Open on" note="The first page when the address names none.">
          <Select label="Open on" value={prefs.start} onChange={(start) => setPrefs({ start })} options={STARTS} />
        </Item>
        <Item label="Feature lists">
          <Segmented label="Feature lists" value={view} onChange={onView} options={CARD_STYLES} />
        </Item>
        <Item label="Recall check" note="Sends the model and year to NHTSA, never the VIN.">
          <Toggle label="Recall check" on={prefs.recalls} onChange={(recalls) => setPrefs({ recalls })} />
        </Item>
      </Panel>
      </div>

      <div id="set-data"><Data /></div>
      <div id="set-about"><About /></div>
    </div>
  );
}

function YourCar({ cars, current }: { cars: readonly Vehicle[]; current: string }) {
  const prefs = usePrefs();
  const [picked, setPicked] = useState(current);
  const car = cars.find((c) => c.id === picked) ?? cars[0];
  if (!car) {
    return (
      <Panel title={heading("your-car")}>
        <p>Add a car to note its head unit and engine computer.</p>
        <div className="coder-links set-links"><Button href="#add-car">Add a car</Button></div>
      </Panel>
    );
  }
  const note: CarNote = prefs.cars[car.id] ?? { head: NOT_SURE, ecu: NOT_SURE };
  const keep = (patch: Partial<CarNote>) => setPrefs({ cars: { ...prefs.cars, [car.id]: { ...note, ...patch } } });
  const options = (list: readonly string[]) => list.map((v) => [v, v] as const);
  return (
    <Panel title={heading("your-car")}>
      {cars.length > 1 && (
        <Item label="Car">
          <Select label="Car to describe" value={car.id} onChange={setPicked} options={cars.map((c) => [c.id, `${carName(c)} (${c.code})`] as const)} />
        </Item>
      )}
      <Item label="Head unit" note="The screen and radio unit.">
        <Select label="Head unit" value={note.head} onChange={(head) => keep({ head })} options={options(headUnits(car.code))} />
      </Item>
      <Item label="Engine computer">
        <Select label="Engine computer" value={note.ecu} onChange={(ecu) => keep({ ecu })} options={options(engineComputers(car.fuel))} />
      </Item>
      <p className="ui-label">Your own notes, shown on Overview and in the report. Nothing reads them from the car, and they do not change which features are listed.</p>
    </Panel>
  );
}

function storages(): Storage[] {
  const found: Storage[] = [];
  for (const get of [() => window.localStorage, () => window.sessionStorage]) {
    try {
      found.push(get());
    } catch {
      // Blocked: there is nothing kept there.
    }
  }
  return found;
}

function Data() {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  // After the dialog has taken focus, move it to the button that changes nothing.
  useEffect(() => {
    if (asking) document.getElementById("set-keep")?.focus();
  }, [asking]);

  const save = async () => {
    try {
      download(`opendiag-browser-${localDate()}.json`, await exportDevice(storages(), await vaultDb()), "application/json");
    } catch {
      toast("Could not read what is stored.");
    }
  };
  const wipe = async () => {
    setBusy(true);
    try {
      // Signing out first, so the account cannot write its cars back afterwards.
      await supabase.auth.signOut({ scope: "local" }).catch(() => {});
      await new Promise((r) => window.setTimeout(r, 100));
      await eraseDevice(storages(), await vaultDb());
      window.location.hash = "overview";
      window.location.reload();
    } catch {
      setBusy(false);
      setAsking(false);
      toast("Could not erase everything.");
    }
  };

  return (
    <Panel title={heading("data")}>
      <Item label="Export" note="Cars, notes, logs, documents and settings, as JSON. No sign-in tokens.">
        <Button icon="download" onClick={() => void save()}>Export</Button>
      </Item>
      <Item label="Erase" note="Removes all of it from this browser and signs you out. An account is not deleted.">
        <Button variant="danger" icon="trash" onClick={() => setAsking(true)}>Erase</Button>
      </Item>
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        title="Erase this browser's data?"
        footer={
          <>
            <button type="button" id="set-keep" className="ui-btn ui-btn-secondary ui-btn-md" onClick={() => setAsking(false)}>Keep it</button>
            <Button variant="danger" disabled={busy} onClick={() => void wipe()}>Erase everything</Button>
          </>
        }
      >
        <p>Cars, notes, logs, documents and settings kept here will be gone. This cannot be undone.</p>
      </Dialog>
    </Panel>
  );
}
