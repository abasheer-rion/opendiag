// Car onboarding: prepare, connect, read, confirm, register. A car is registered only from here, after its VIN was read.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Icon, Segmented, Select } from "@opendiag/ui";
import { chassis } from "virtual:opendiag-data";
import { yearsLabel } from "../../lib/cars.ts";
import { chassisYears, FUELS, TUNES, type Fuel, type Tune, type Vehicle } from "../garage/garage.ts";
import { carName } from "../garage/vin.ts";
import type { Registered } from "../account/register.ts";
import { READ_KEY, readPending, vinMaker, type ObdRead } from "./record.ts";
import { ConnectError, readFromCar, type Failure, type Opener, type Stage } from "./session.ts";
import { pickBluetooth, pickSerial, support } from "./transports.ts";
import "./connect.css";

const SORTED = [...chassis].sort((a, b) => a.code.localeCompare(b.code));
const OPTIONS = [["", "Choose your chassis"] as const, ...SORTED.map((c) => [c.code, `${c.code} · ${c.models.join(", ")} · ${yearsLabel(c.years)}`] as const)];

/** Adapters a web page cannot drive, and what can. */
const ELSEWHERE = [
  ["ENET (Ethernet) cable", "Local helper or desktop app"],
  ["Wi-Fi ELM327", "Command-line tool"],
  ["bootmod3 and MHD wireless adapters", "Not supported yet"],
  ["K+DCAN cable", "Not supported yet"],
] as const;

const STEPS = ["Prepare", "Connect", "Read", "Confirm", "Register"] as const;
type Screen = "prepare" | "pick" | "reading" | "problem" | "confirm" | "register" | "done";
const STEP_OF: Record<Screen, number> = { prepare: 0, pick: 1, reading: 2, problem: 1, confirm: 3, register: 4, done: 4 };

const STAGES: readonly (readonly [Stage, string])[] = [["adapter", "Waking the adapter"], ["car", "Reaching the car"], ["vin", "Reading the VIN"], ["codes", "Counting codes"]];

type Problem = Failure | "not-bmw";
const PROBLEMS: Record<Problem, readonly [string, string]> = {
  open: ["Could not open the adapter", "Close any other app using it, unplug it, plug it back in and try again."],
  "no-adapter": ["The adapter did not reply", "Check it is an ELM327-type adapter, fully plugged in. For Bluetooth, check you picked the adapter."],
  "car-off": ["The car did not reply", "Turn the ignition on and check the adapter sits firmly in the port. Some older cars may not work yet."],
  "no-vin": ["No VIN from this car", "The car did not give a VIN, so it cannot be registered. You can still add it by hand."],
  timeout: ["The car took too long", "Leave the ignition on and try again."],
  unplugged: ["The connection dropped", "The adapter was unplugged or went out of range. Plug it in and try again."],
  cancelled: ["Stopped", "Nothing was saved."],
  "not-bmw": ["That car is not a BMW", "Its VIN belongs to another maker. Only BMW is supported so far."],
};

const stored = (key: string) => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};
const keep = (key: string, value: string | undefined) => {
  try {
    if (value === undefined) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // Storage is off: registering has to happen before the tab closes.
  }
};
const count = (n: number | null) => (n === null ? "No answer" : String(n));

export interface ConnectProps {
  cars: readonly Vehicle[];
  email: string | undefined;
  registered: readonly string[];
  onSave: (v: Vehicle) => void;
  onRegister: (v: Vehicle) => Promise<Registered>;
  onDiscard: (id: string) => void;
  /** Makes this the car the app is showing. */
  onOpen: (id: string) => void;
}

export function Connect({ cars, email, registered, onSave, onRegister, onDiscard, onOpen }: ConnectProps) {
  const can = support();
  const supported = can.serial || can.bluetooth;
  /** A car read earlier in this browser and not yet on the account: it can be finished without the car. */
  const [read, setRead] = useState<ObdRead | undefined>(() => {
    const r = readPending(stored(READ_KEY), cars);
    return r && !registered.includes(r.carId) ? r : undefined;
  });
  const [car, setCar] = useState(() => cars.find((c) => c.id === read?.carId));
  const [screen, setScreen] = useState<Screen>(read ? "register" : "prepare");
  const [fresh, setFresh] = useState(false);
  const [problem, setProblem] = useState<Problem>("open");
  const [stage, setStage] = useState<Stage>("adapter");
  const [code, setCode] = useState("");
  const [model, setModel] = useState("");
  const [year, setYear] = useState<number>();
  const [fuel, setFuel] = useState<Fuel>("petrol");
  const [tune, setTune] = useState<Tune>("unsure");
  const [note, setNote] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** The account already has this VIN, and this is its copy. */
  const [had, setHad] = useState<Vehicle>();
  const openers = useRef<Opener[]>(undefined);
  const abort = useRef<AbortController>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => heading.current?.focus({ preventScroll: true }), [screen]);

  const picked = SORTED.find((c) => c.code === code);
  const years = picked ? chassisYears(picked, new Date().getFullYear()) : [];
  const maker = read ? vinMaker(read.vin) : undefined;
  const wanted = year ?? maker?.year;
  const shownYear = wanted !== undefined && years.includes(wanted) ? wanted : years[0];
  // Not while saving: the account's list can update before the success screen is up.
  const on = !busy && !!car && (car.id === had?.id || registered.includes(car.id));

  const fail = (p: Problem) => {
    setProblem(p);
    setScreen("problem");
  };

  const run = async (list: Opener[]) => {
    const control = new AbortController();
    abort.current = control;
    setStage("adapter");
    setScreen("reading");
    try {
      const r = await readFromCar(list, { signal: control.signal, onStage: setStage });
      if (control.signal.aborted) return;
      if (vinMaker(r.vin).kind === "other") return fail("not-bmw");
      // The same VIN is the same car: its details carry over and no second copy is made.
      const known = cars.find((c) => c.vin === r.vin);
      setRead({ ...r, carId: known?.id ?? crypto.randomUUID(), at: Date.now() });
      setFresh(true);
      setNote(undefined);
      const mine = known && registered.includes(known.id) ? known : undefined;
      setHad(mine);
      setCode(known?.code ?? "");
      setModel(known?.model ?? "");
      setYear(known?.year);
      setFuel(known?.fuel ?? "petrol");
      setTune(known?.tune ?? "unsure");
      // Already on the account: show the reading, change nothing.
      if (mine) {
        setCar(mine);
        return setScreen("register");
      }
      setScreen("confirm");
    } catch (e) {
      const kind = e instanceof ConnectError ? e.kind : "open";
      if (kind === "cancelled") setScreen("pick");
      else fail(kind);
    }
  };

  const pick = async (choose: () => Promise<Opener[] | undefined>) => {
    try {
      const list = await choose();
      if (!list) return;
      openers.current = list;
      await run(list);
    } catch {
      fail("open");
    }
  };

  const save = async () => {
    if (!read || shownYear === undefined) return;
    const v: Vehicle = { id: had?.id ?? read.carId, code, model: model.trim(), year: shownYear, fuel, tune, vin: read.vin };
    added.current = cars.some((c) => c.id === v.id) ? undefined : v.id;
    onSave(v);
    keep(READ_KEY, JSON.stringify(read));
    setCar(v);
    setNote(undefined);
    setScreen("register");
  };

  /** The car this flow put in the browser, to take out again if the account turns out to hold it. */
  const added = useRef<string>(undefined);

  /** The account has this VIN already: show its copy instead of making another. */
  const found = (existing: Vehicle) => {
    if (added.current && added.current !== existing.id) onDiscard(added.current);
    added.current = undefined;
    keep(READ_KEY, undefined);
    setHad(existing);
    setCar(existing);
    setNote(undefined);
    setScreen("register");
  };

  const register = async () => {
    if (!car) return;
    setBusy(true);
    setNote(undefined);
    const done = await onRegister(car);
    setBusy(false);
    if ("error" in done) return setNote(done.error);
    if ("existing" in done) return found(done.existing);
    keep(READ_KEY, undefined);
    setScreen("done");
  };

  const again = () => {
    keep(READ_KEY, undefined);
    setRead(undefined);
    setCar(undefined);
    setHad(undefined);
    setNote(undefined);
    setScreen("prepare");
  };

  const title = (text: string) => <h1 ref={heading} tabIndex={-1}>{text}</h1>;
  const foot = (children: ReactNode) => <div className="co-foot">{children}</div>;

  if (!supported && screen !== "register" && screen !== "done") {
    return (
      <div className="co">
        <div className="co-body">
          <span className="co-mark" aria-hidden><Icon name="carOff" size={40} /></span>
          {title("This browser cannot reach a car")}
          <p>Use Chrome or Edge on a computer. Safari, Firefox, iPhone and iPad cannot talk to adapters.</p>
          <p>Wi-Fi adapters and ENET cables cannot be used from any browser.</p>
          {foot(<><Button variant="tertiary" href="#add-car">Add without connecting</Button><Button variant="primary" href="#demo">Try the demo</Button></>)}
        </div>
      </div>
    );
  }

  const step = STEP_OF[screen];
  const at = STAGES.findIndex(([s]) => s === stage);
  return (
    <div className="co">
      <ol className="co-steps" aria-label="Steps">
        {STEPS.map((s, i) => <li key={s} className={i <= step ? "on" : ""} aria-current={i === step ? "step" : undefined}><span>{s}</span></li>)}
      </ol>
      <p className="coder-sr" role="status">{screen === "reading" ? STAGES[at]![1] : screen === "done" ? "Car registered" : ""}</p>
      <div className="co-body" key={screen}>
        {screen === "prepare" && (
          <>
            {title("Connect your car")}
            <ul className="co-list">
              <li><Icon name="car" size={20} /><span>Plug the adapter into the port under the dash, driver side.</span></li>
              <li><Icon name="bolt" size={20} /><span>Turn the ignition on. The engine can stay off.</span></li>
              <li><Icon name="module" size={20} /><span>USB cable: plug it into this computer. Older Bluetooth adapter: pair it in your computer's settings first.</span></li>
            </ul>
            <p className="co-small">It only reads. ENET cables need the OpenDiag helper running on this computer (or the desktop app); a web page cannot open them directly. Not yet tried on a real car.</p>
            {foot(<><Button variant="tertiary" href="#overview">Cancel</Button><Button variant="primary" onClick={() => setScreen("pick")}>Ready</Button></>)}
          </>
        )}
        {screen === "pick" && (
          <>
            {title("Pick your adapter")}
            <p>Your browser will ask which one to use.</p>
            <div className="co-choices">
              <button type="button" className="co-choice" disabled={!can.serial} onClick={() => void pick(pickSerial)}>
                <b>USB cable</b><span>{can.serial ? "OBDLink EX or SX, ELM327 USB" : "Not available in this browser"}</span>
              </button>
              <button type="button" className="co-choice" disabled={!can.bluetooth} onClick={() => void pick(pickBluetooth)}>
                <b>Bluetooth LE</b><span>{can.bluetooth ? "OBDLink CX, Veepeak BLE, Vgate iCar Pro. No pairing needed" : "Not available in this browser"}</span>
              </button>
              <button type="button" className="co-choice" disabled={!can.serial} onClick={() => void pick(pickSerial)}>
                <b>Paired Bluetooth</b><span>{can.serial ? "OBDLink MX+ or LX, older ELM327. Pair it in your computer first" : "Not available in this browser"}</span>
              </button>
            </div>
            <h2 className="co-sub">Not from a browser</h2>
            <dl className="co-other">
              {ELSEWHERE.map(([name, where]) => <div key={name}><dt>{name}</dt><dd>{where}</dd></div>)}
            </dl>
            {foot(<Button variant="tertiary" onClick={() => setScreen("prepare")}>Back</Button>)}
          </>
        )}
        {screen === "reading" && (
          <>
            {title("Talking to your car")}
            <ol className="co-list">
              {STAGES.map(([id, text], i) => (
                <li key={id} className={i < at ? "done" : i === at ? "now" : "next"}>
                  <span className="co-tick" aria-hidden>{i < at ? <Icon name="check" size={14} /> : null}</span>
                  <span>{text}<span className="coder-sr">{i < at ? ", done" : i === at ? ", in progress" : ""}</span></span>
                </li>
              ))}
            </ol>
            {foot(<Button variant="tertiary" onClick={() => abort.current?.abort()}>Cancel</Button>)}
          </>
        )}
        {screen === "problem" && (
          <>
            <span className="co-mark" aria-hidden><Icon name="alert" size={40} /></span>
            {title(PROBLEMS[problem][0])}
            <p role="alert">{PROBLEMS[problem][1]}</p>
            {foot(<>
              {problem === "no-vin" || problem === "not-bmw"
                ? <Button variant="tertiary" href={problem === "no-vin" ? "#add-car" : "#overview"}>{problem === "no-vin" ? "Add without connecting" : "Close"}</Button>
                : <Button variant="tertiary" onClick={() => setScreen("pick")}>Pick another</Button>}
              <Button variant="primary" onClick={() => (openers.current ? void run(openers.current) : setScreen("pick"))}>Try again</Button>
            </>)}
          </>
        )}
        {screen === "confirm" && read && (
          <form className="co-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            {title("Is this your car?")}
            <label className="co-field">
              <span>VIN, read from the car</span>
              <input className="ui-input co-vin" value={read.vin} readOnly />
            </label>
            {maker?.kind === "unknown" && <p className="co-warn">We do not recognise this maker code. Only BMW is supported.</p>}
            <div className="co-field"><span aria-hidden>Chassis</span><Select label="Chassis" value={code} onChange={setCode} options={OPTIONS} /></div>
            <label className="co-field">
              <span>Badge on the car</span>
              <input className="ui-input" value={model} required maxLength={20} placeholder="320i" onChange={(e) => setModel(e.target.value)} />
            </label>
            {picked && <div className="co-field"><span aria-hidden>Year</span><Select label="Year" value={String(shownYear)} onChange={(v) => setYear(Number(v))} options={years.map((y) => [String(y), String(y)] as const)} /></div>}
            {picked && maker?.year !== undefined && !years.includes(maker.year) && <p className="co-warn">The VIN suggests {maker.year}, which this chassis was not sold in. Check both.</p>}
            <div className="co-field"><span aria-hidden>Fuel</span><Segmented label="Fuel" value={fuel} onChange={setFuel} options={FUELS} /></div>
            <div className="co-field"><span aria-hidden>Engine software</span><Segmented label="Engine software" value={tune} onChange={setTune} options={TUNES} /></div>
            {foot(<>
              <Button variant="tertiary" onClick={again}>Start over</Button>
              <Button variant="primary" type="submit" loading={busy} disabled={!picked || model.trim() === ""}>Save car</Button>
            </>)}
          </form>
        )}
        {screen === "register" && read && car && (
          <>
            {title(on ? "Already on your account" : fresh ? "First reading" : "Finish registering")}
            <p><b>{carName(car)}</b><br /><span className="co-vin">{car.vin}</span></p>
            <dl className="co-reading">
              <div><dt>Stored codes</dt><dd>{count(read.stored)}</dd></div>
              <div><dt>Pending codes</dt><dd>{count(read.pending)}</dd></div>
            </dl>
            <p className="co-small">Engine computer only. Read from this car on {new Date(read.at).toLocaleString()}.</p>
            {!on && !email && <p>Saved in this browser. Sign in, then come back here to register it.</p>}
            {!on && email && <p className="co-small">Registering sends the car's details and VIN to {email}.</p>}
            {note && <p className="co-warn" role="alert">{note}</p>}
            {foot(<>
              <Button variant="tertiary" onClick={again}>Read a car again</Button>
              {on ? <Button variant="primary" href="#overview" onClick={() => onOpen(car.id)}>Open car</Button>
                : email ? <Button variant="primary" loading={busy} onClick={() => void register()}>Register car</Button>
                : <Button variant="primary" href="#account">Sign in</Button>}
            </>)}
            {!on && <Button variant="tertiary" href="#overview">Not now</Button>}
          </>
        )}
        {screen === "done" && car && (
          <>
            <span className="co-mark co-pulse" aria-hidden><Icon name="check" size={40} /></span>
            {title("Car registered")}
            <p>{carName(car)} is on your account.</p>
            {foot(<><Button variant="tertiary" href="#account">See account</Button><Button variant="primary" href="#overview">Go to overview</Button></>)}
          </>
        )}
      </div>
    </div>
  );
}
