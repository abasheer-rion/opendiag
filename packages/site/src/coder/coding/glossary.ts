// Plain explanations for the hover cards: one for every feature, plus the terms around them.
// Module, legal note and parts come from the catalogue, so they are written in one place.
import { feature } from "./catalogue.ts";
import { currentUnits } from "../settings/prefs.ts";
import { SERVICE_ITEMS, serviceItem } from "../service/service.ts";
import { formatDistance } from "../settings/units.ts";

export const FEATURE_TEXT: Readonly<Record<string, string>> = {
  "engine-memory": "Fault codes the engine computer has saved. A code points at a system with a problem, not always at the broken part.",
  "info-memory": "A side log of events the car noted, often without a warning lamp. Clues, not proof of a fault.",
  "permanent-codes": "Emissions fault codes that no scan tool can erase. The car removes them itself once its own checks pass after a repair.",
  "pending-codes": "A problem seen once but not confirmed. It becomes a stored fault if it keeps happening.",
  "battery-status": "The battery's voltage, and a rough charge figure worked out from it. It is not a health test.",
  "battery-registration": "Tells the car's charging control that a new battery is fitted, so it stops treating it like the old worn one.",
  drl: "Lights that come on by themselves in daylight so others can see you.",
  "drl-brightness": "Angel eyes are the light rings in the headlights. This sets how bright they glow as daytime lights.",
  welcome: "Some outside lights switch on for a short while when you unlock the car, so you can find it in the dark.",
  "brake-force": "Under very hard braking the brake lamps flash or light a bigger area, to warn the driver behind.",
  "blink-count": "How many times the indicators flash after one light tap of the stalk.",
  "lock-flash": "The indicators blink when you lock or unlock, so you know it worked.",
  "us-markers": "The amber lamps on the sides of US cars.",
  "led-headlights": "Headlamp units that use LEDs. They are physical parts, so a setting cannot create them.",
  "high-beam-assist": "A windscreen camera dips the high beams for oncoming cars and cars ahead.",
  "fog-lamps": "Low, wide lights at the front for fog, heavy rain or snow.",
  "folding-mirrors": "Door mirrors with motors that fold them in against the car.",
  "mirror-fold": "Holding the lock button on the remote folds the door mirrors.",
  "window-remote": "Holding a button on the remote opens or closes the windows from outside.",
  "mirror-tilt": "In reverse, a door mirror tips down so you can see the kerb.",
  "digital-speed": "Shows your speed as a number on the instrument display, beside the normal dial.",
  disclaimer: "The notice you accept when the centre screen starts. This sets how long it stays.",
  "sport-menu": "A centre screen page with live gauges such as power and torque.",
  "video-motion": "Keeps video playing on the centre screen while the car is moving.",
  "engine-sound": "Engine noise added through the cabin speakers.",
  "exhaust-flap": "A valve in the exhaust that changes how loud it is.",
  burble: "Software changes that add pops when you lift off, or that drop exhaust filters.",
  "start-stop": "Stops the engine when you are standing still and restarts it when you move off.",
  "clear-emissions": "Erasing an engine warning without fixing what caused it.",
  airbag: "Any change to the airbags or seat belt tensioners.",
  "abs-dsc": "ABS stops the wheels locking. DSC helps the car keep going where you steer.",
  "assist-off": "Switching off lane departure or collision warnings by coding.",
  immobiliser: "The electronic lock that stops the engine starting without the right key.",
  mileage: "The distance the car records as driven.",
};

export const TERMS = {
  retrofit: ["Retrofit", "Adding equipment the car did not leave the factory with. It usually needs parts, sometimes wiring, then coding."],
  vin: ["VIN", "Vehicle identification number: the 17 characters that identify one car."],
  cbs: ["CBS", "Condition Based Service: how a BMW counts down to each service item. Reading or resetting it is not possible here yet."],
  vault: ["Vault", "Files and a service log you keep. They stay in this browser and are not uploaded. Clearing the browser's data removes them, so export a copy."],
  coding: ["Coding", "Changing settings stored in the car's computers to alter how fitted equipment behaves. It does not add hardware."],
  backup: ["Backup", "A copy of the settings from before a change, so they can be put back."],
  car: ["Your car", "Connect a car to read its VIN and count its codes, using a USB or Bluetooth adapter in Chrome or Edge."],
  internet: ["Internet", "Whether this browser reports a network connection. It does not prove any site can be reached."],
  cable: ["Cable (ENET)", "ENET is an Ethernet cable to the car's diagnostic port. A web page cannot use it directly: run the OpenDiag helper on the same computer and pair with its code, or use the desktop app."],
  dtc: ["Fault code (DTC)", "A short code, such as P0301, that a car's computer saves when it notices a problem. It points at a system, not always at the broken part."],
  obd: ["OBD-II", "The standard diagnostic socket under the dash of most cars built since the late 1990s, and the standard way to ask for engine fault codes."],
  module: ["Control unit (module)", "A small computer in the car that looks after one job, such as the engine, brakes or airbags. A car has many, and each keeps its own fault codes."],
  adapter: ["Adapter", "A small plug-in device between the car's socket and your computer, over USB or Bluetooth. This app reads through ELM327-type adapters."],
  freeze: ["Freeze frame", "A snapshot of readings, such as speed and engine temperature, that the car saved at the moment it stored a fault."],
  readiness: ["Readiness tests", "Self-checks the car runs on its own after codes are cleared. Some emissions checks need them to be finished first."],
  clear: ["Clear codes", "Erasing the stored codes in a control unit. It repairs nothing, so a code comes back if the problem is still there."],
  "hard-clear": ["Hard clear", "Clearing the codes in the whole car at once, and also erasing the history saved with each code. The readiness tests then start again. Only in the Mac app's Pro mode, on a simulated car so far."],
  chassis: ["Chassis code", "BMW's short name for a car generation, such as F30. Model and year ranges come from public lists, and those lists sometimes disagree."],
  confidence: ["Low confidence", "We have few public sources for this, or they disagree, and nobody has checked it on a real car. Treat it as a hint, not a fact."],
  mil: ["Engine warning lamp", "The engine-shaped lamp on the dash. It comes on when the engine computer has stored an emissions-related fault."],
  simulated: ["Simulated car", "A pretend car built into the app. Nothing is sent to a real car, so you can look around without any risk to yours."],
} as const satisfies Record<string, readonly [string, string]>;

export type TermId = keyof typeof TERMS;

export interface Word {
  id: string;
  title: string;
  text: string;
  /** Where the word is used, for the filter and the link. */
  kind: "Term" | "Coding feature" | "Service item";
  /** Address of the page that uses it, if there is one. */
  href?: string;
}

/** Every explained word in one list, A to Z. The hover cards and the Library read the same tables. */
export function glossaryWords(): Word[] {
  const words: Word[] = [
    ...Object.entries(TERMS).map(([id, [title, text]]): Word => ({ id, title, text, kind: "Term" })),
    ...Object.entries(FEATURE_TEXT).flatMap(([id, text]): Word[] => {
      const f = feature(id);
      return f ? [{ id, title: f.name, text, kind: "Coding feature", href: `#${f.group}/${f.id}` }] : [];
    }),
    ...SERVICE_ITEMS.map((s): Word => ({ id: s.id, title: s.name, text: s.text, kind: "Service item", href: "#service" })),
  ];
  return words.sort((a, b) => a.title.localeCompare(b.title, "en", { sensitivity: "base" }));
}

export interface Explanation {
  title: string;
  text: string;
  rows: (readonly [string, string])[];
  legal?: string;
}

export function explain(id: string, u = currentUnits()): Explanation | undefined {
  const f = feature(id);
  if (f) {
    const text = FEATURE_TEXT[id] ?? (f.status === "later" ? f.does : undefined);
    if (!text) return undefined;
    const rows: (readonly [string, string])[] = [
      ["Usually in", f.module ? `${f.module} (low confidence)` : "Not known"],
      ["On a 320i (unverified)", f.fit],
    ];
    if (f.parts) rows.push(["Parts needed", f.parts]);
    if (f.reason) rows.push(["Not offered", f.reason]);
    // These two notes only repeat the text or the legal line.
    if (f.note && id !== "us-markers" && id !== "permanent-codes") rows.push(["Note", f.note]);
    return { title: f.name, text, rows, ...(f.legal ? { legal: f.legal } : {}) };
  }
  const s = serviceItem(id);
  if (s) {
    const every = [s.km && formatDistance(s.km, u), s.months && `${s.months} months`].filter(Boolean).join(" or ");
    return { title: s.name, text: s.text, rows: [["Every (made up for the simulator)", every]] };
  }
  if (!Object.hasOwn(TERMS, id)) return undefined;
  const [title, text] = TERMS[id as TermId];
  return { title, text, rows: [] };
}

/** The card as one string, for screen readers. */
export function describe(id: string): string {
  const e = explain(id);
  if (!e) return "";
  const parts = [e.text, ...e.rows.map(([k, v]) => `${k}: ${v}`), e.legal, feature(id) || serviceItem(id) ? "Not tried on a real car." : undefined];
  return parts.flatMap((p) => (p ? [p.replace(/\.?$/, ".")] : [])).join(" ");
}
