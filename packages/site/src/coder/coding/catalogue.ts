// Every feature the Web coder lists, for a 2017 BMW F30 320i. The values are made up for the
// simulated car: no real option names, addresses or byte values. Module names are a low-confidence
// "usually in". Nothing here has been tried on a real car.

import { PLANNED } from "./planned.ts";
import { SERVICE_ITEMS, isServiceKey, serviceState, serviceStock, todayDay, validServiceValue } from "../service/service.ts";

export type Status = "sim" | "read" | "hardware" | "none" | "later";

export const STATUS_LABEL: Record<Status, string> = {
  sim: "Not possible yet",
  read: "Read only",
  hardware: "Needs hardware (not codable)",
  none: "Not offered",
  later: "Not possible yet",
};

export type Control =
  | { kind: "toggle" }
  | { kind: "slider"; min: number; max: number; step: number; unit: string }
  | { kind: "segmented"; options: readonly (readonly [number, string])[] };

export const GROUPS = [
  { id: "overview", label: "Overview", section: "Car", icon: "home" },
  { id: "scan", label: "Scan", section: "Car", icon: "module" },
  { id: "sensors", label: "Sensors", section: "Car", icon: "gauge" },
  { id: "logs", label: "Log reader", section: "Car", icon: "chart" },
  { id: "report", label: "Report", section: "Car", icon: "report" },
  { id: "engine", label: "Engine memory", section: "Faults", icon: "engine" },
  { id: "info", label: "Information memory", section: "Faults", icon: "list" },
  { id: "permanent", label: "Permanent", section: "Faults", icon: "lock" },
  { id: "pending", label: "Pending", section: "Faults", icon: "compass" },
  { id: "battery", label: "Battery", section: "Faults", icon: "battery" },
  { id: "lighting", label: "Lighting", section: "Change", icon: "bolt" },
  { id: "headlights", label: "Headlights & retrofits", section: "Change", icon: "wrench" },
  { id: "comfort", label: "Comfort", section: "Change", icon: "car" },
  { id: "locking", label: "Locking", section: "Change", icon: "lock" },
  { id: "cluster", label: "Cluster", section: "Change", icon: "gauge" },
  { id: "idrive", label: "iDrive", section: "Change", icon: "module" },
  { id: "exhaust", label: "Exhaust", section: "Change", icon: "thermometer" },
  { id: "never", label: "Never offered", section: "Change", icon: "wrenchOff" },
  { id: "documents", label: "Documents", section: "Vault", icon: "report" },
  { id: "service", label: "Service", section: "Vault", icon: "calendar" },
  { id: "backups", label: "Backups", section: "Vault", icon: "backup" },
  { id: "library", label: "Library", section: "Learn", icon: "book" },
  { id: "account", label: "Account", section: "Account", icon: "user" },
  { id: "settings", label: "Settings", section: "Account", icon: "gear" },
] as const;

export type GroupId = "logs" | "report" | (typeof GROUPS)[number]["id"];

export interface Feature {
  id: string;
  group: Exclude<GroupId, "overview" | "scan" | "sensors" | "logs" | "report" | "documents" | "service" | "backups" | "settings" | "account" | "library">;
  /** Heading on the page. Set on every feature of the pages listed in SECTIONS. */
  section?: string;
  name: string;
  does: string;
  status: Status;
  /** Only on features with status "sim". */
  control?: Control;
  /** Value of the simulated car before any change. */
  stock?: number;
  /** "Usually in" module, low confidence. */
  module?: string;
  fit: string;
  legal?: string;
  parts?: string;
  /** Why it is not offered. */
  reason?: string;
  note?: string;
}

/** The headings on each coding page, in the order shown. */
export const SECTIONS: Readonly<Record<string, readonly string[]>> = {
  lighting: ["Welcome and leaving lights", "Headlights", "Daytime and angel eyes", "Indicators and brake lights", "Interior"],
  headlights: ["Headlight retrofits", "Fog lamp retrofits", "Mirror retrofits"],
  comfort: ["Windows and roof", "Mirrors", "Seats and climate", "Wipers and boot", "Parking aids"],
  locking: ["Locking", "Unlocking", "Beeps and feedback", "Doors and boot"],
  cluster: ["Speed and gears", "Warnings and messages", "Fuel and economy", "Look and start-up", "Sport and extra displays"],
  idrive: ["Start-up", "Screens and video", "Phone and voice", "Navigation and radio", "Sound", "Menus and gauges"],
  exhaust: ["Speaker sound", "Exhaust hardware"],
  never: ["Emissions", "Safety systems", "Theft and fraud"],
};

const onOff = { kind: "toggle" } as const;
const EQUIP = "Depends on factory options. Check your VIN.";

const CORE: readonly Feature[] = [
  { id: "engine-memory", group: "engine", name: "Engine memory", does: "Codes stored by the engine computer.", status: "read", module: "DME", fit: "Yes." },
  { id: "info-memory", group: "info", name: "Information memory", does: "Background entries, usually with no warning lamp.", status: "read", fit: "Likely." },
  { id: "permanent-codes", group: "permanent", name: "Permanent codes", does: "Emissions codes no tool can erase.", status: "read", module: "DME", fit: "Likely.", note: "The car drops them by itself after its own checks pass." },
  { id: "pending-codes", group: "pending", name: "Pending codes", does: "Seen once, not confirmed yet.", status: "read", module: "DME", fit: "Yes." },
  { id: "battery-status", group: "battery", name: "Battery status", does: "Voltage and estimated charge.", status: "read", fit: "Likely." },
  { id: "battery-registration", group: "battery", name: "Battery registration", does: "Tells the car a new battery is fitted.", status: "none", reason: "Not yet: needs testing on real hardware.", fit: "Yes.", note: "Match the battery type and capacity. A different type or capacity also needs coding." },

  { id: "drl", group: "lighting", section: "Daytime and angel eyes", name: "Daytime running lights", does: "Lights on in daylight.", status: "sim", control: onOff, stock: 1, module: "FEM", fit: EQUIP, legal: "Daytime light rules vary by country." },
  { id: "drl-brightness", group: "lighting", section: "Daytime and angel eyes", name: "Angel eye brightness", does: "Dims or brightens the daytime rings.", status: "sim", control: { kind: "slider", min: 0, max: 100, step: 5, unit: "%" }, stock: 60, module: "FEM", fit: "Xenon or LED headlights. Check your VIN.", legal: "Changed light output may fail inspection." },
  { id: "welcome", group: "lighting", section: "Welcome and leaving lights", name: "Welcome lights", does: "Outside lights greet you on unlock.", status: "sim", control: onOff, stock: 0, module: "FEM", fit: "Yes, lamps vary.", legal: "Fog lamp use may be restricted." },
  { id: "brake-force", group: "lighting", section: "Indicators and brake lights", name: "Brake force display", does: "Brake lamps flash or grow under hard braking.", status: "sim", control: { kind: "segmented", options: [[0, "Off"], [1, "Bigger"], [2, "Flash"]] }, stock: 0, module: "FEM", fit: EQUIP, legal: "Flashing brake lights are illegal in many places, including some US states." },
  { id: "blink-count", group: "lighting", section: "Indicators and brake lights", name: "One-touch blinks", does: "Flashes per stalk tap.", status: "sim", control: { kind: "segmented", options: [[1, "1"], [3, "3"], [5, "5"]] }, stock: 3, module: "FEM", fit: "Yes.", legal: "Local indicator rules apply." },
  { id: "lock-flash", group: "lighting", section: "Indicators and brake lights", name: "Lock and unlock flashes", does: "Indicators confirm locking.", status: "sim", control: onOff, stock: 1, module: "FEM", fit: "Yes.", legal: "Local indicator rules apply." },
  { id: "us-markers", group: "lighting", section: "Indicators and brake lights", name: "US amber side markers", does: "Pretend setting for how the amber markers behave.", status: "sim", control: { kind: "segmented", options: [[0, "As built"], [1, "Changed"]] }, stock: 0, module: "FEM", fit: "Depends on market.", legal: "US cars must keep amber side markers. Changing them may be illegal." },

  { id: "led-headlights", group: "headlights", section: "Headlight retrofits", name: "LED headlights", does: "Brighter lamp units.", status: "hardware", module: "FEM", fit: EQUIP, parts: "Lamp units, possibly harness and bracket parts. Would also need coding, which is not offered.", legal: "Use lamps approved for your market." },
  { id: "high-beam-assist", group: "headlights", section: "Headlight retrofits", name: "High beam assistant", does: "A camera dips high beams for you.", status: "hardware", module: "FEM", fit: EQUIP, parts: "Camera and matching switch.", legal: "Market rules apply." },
  { id: "fog-lamps", group: "headlights", section: "Fog lamp retrofits", name: "Fog lamps", does: "Low front light.", status: "hardware", module: "FEM", fit: EQUIP, parts: "Lamps and wiring.", legal: "Use only as permitted." },
  { id: "folding-mirrors", group: "headlights", section: "Mirror retrofits", name: "Folding mirrors", does: "Mirrors fold on power.", status: "hardware", module: "FEM", fit: EQUIP, parts: "Folding mirror hardware." },

  { id: "mirror-fold", group: "comfort", section: "Mirrors", name: "Mirror fold with remote", does: "Hold lock to fold the mirrors.", status: "sim", control: onOff, stock: 0, module: "FEM", fit: "Only with folding mirrors." },
  { id: "window-remote", group: "comfort", section: "Windows and roof", name: "Windows from remote", does: "Open or close windows and sunroof from the fob.", status: "sim", control: onOff, stock: 0, module: "FEM", fit: "Yes. Sunroof only if fitted.", legal: "Watch for trapped people or pets." },
  { id: "mirror-tilt", group: "comfort", section: "Mirrors", name: "Mirror tilt in reverse", does: "Lowers the mirror to show the kerb.", status: "sim", control: onOff, stock: 0, module: "FEM", fit: "Memory mirrors likely needed. Check your VIN." },

  { id: "digital-speed", group: "cluster", section: "Speed and gears", name: "Digital speed", does: "Speed as a number. The dial stays.", status: "sim", control: onOff, stock: 0, module: "KOMBI", fit: "Yes, likely." },

  { id: "disclaimer", group: "idrive", section: "Start-up", name: "Start-up notice", does: "How long the legal prompt stays.", status: "sim", control: { kind: "segmented", options: [[0, "Normal"], [1, "Short"]] }, stock: 0, module: "HU_NBT or other head unit", fit: "Depends on the head unit." },
  { id: "sport-menu", group: "idrive", section: "Menus and gauges", name: "Sport gauges menu", does: "Adds the gauge page to the screen.", status: "sim", control: onOff, stock: 0, module: "HU_NBT or other head unit", fit: EQUIP, legal: "Do not watch gauges while driving." },
  { id: "video-motion", group: "idrive", section: "Screens and video", name: "Video in motion", does: "Plays video while driving.", status: "none", reason: "Driver distraction, widely illegal.", fit: "Not offered.", legal: "Video for the driver on the move is illegal in many places." },

  { id: "engine-sound", group: "exhaust", section: "Speaker sound", name: "Speaker engine sound", does: "Engine noise played by the speakers. Turn off to mute.", status: "sim", control: onOff, stock: 1, fit: "Only if fitted." },
  { id: "exhaust-flap", group: "exhaust", section: "Exhaust hardware", name: "Exhaust flap", does: "Opens or closes a factory valve.", status: "none", reason: "A 320i is not expected to have one (unverified).", fit: "Unlikely.", legal: "Noise laws apply." },
  { id: "burble", group: "exhaust", section: "Exhaust hardware", name: "Burbles and filter changes", does: "Changes to exhaust noise or filters.", status: "none", reason: "Emissions and noise rules.", fit: "Not offered." },

  { id: "start-stop", group: "never", section: "Emissions", name: "Auto start-stop off", does: "Stops the automatic engine stop for good.", status: "none", reason: "Emissions equipment.", fit: "Not offered." },
  { id: "clear-emissions", group: "never", section: "Emissions", name: "Clear emissions codes or engine light", does: "Removes the warning without a repair.", status: "none", reason: "Hides emissions problems.", fit: "Not offered." },
  { id: "airbag", group: "never", section: "Safety systems", name: "Airbag changes", does: "Anything in the airbag system.", status: "none", reason: "Protects people in a crash.", fit: "Not offered." },
  { id: "abs-dsc", group: "never", section: "Safety systems", name: "ABS and DSC changes", does: "Anything in braking or stability control.", status: "none", reason: "Keeps the car controllable.", fit: "Not offered." },
  { id: "assist-off", group: "never", section: "Safety systems", name: "Lane or collision warning off", does: "Turns driver warnings off.", status: "none", reason: "Driver warning system.", fit: "Not offered." },
  { id: "immobiliser", group: "never", section: "Theft and fraud", name: "Immobiliser", does: "Anti-theft coding.", status: "none", reason: "Theft protection.", fit: "Not offered." },
  { id: "mileage", group: "never", section: "Theft and fraud", name: "Mileage", does: "Changes the odometer.", status: "none", reason: "Fraud.", fit: "Not offered." },
];

export const FEATURES: readonly Feature[] = [...CORE, ...PLANNED];

export const feature = (id: string): Feature | undefined => FEATURES.find((f) => f.id === id);

export type Values = Readonly<Record<string, number>>;

export function stockValues(): Record<string, number> {
  return { ...Object.fromEntries(FEATURES.filter((f) => f.status === "sim").map((f) => [f.id, f.stock ?? 0])), ...serviceStock() };
}

export function validValue(id: string, v: unknown): boolean {
  if (isServiceKey(id)) return validServiceValue(id, v);
  const f = feature(id);
  if (!f || f.status !== "sim" || !f.control || typeof v !== "number" || !Number.isInteger(v)) return false;
  const c = f.control;
  if (c.kind === "toggle") return v === 0 || v === 1;
  if (c.kind === "slider") return v >= c.min && v <= c.max && (v - c.min) % c.step === 0;
  return c.options.some(([x]) => x === v);
}

export function valueLabel(id: string, v: number): string {
  const c = feature(id)?.control;
  if (!c) return String(v);
  if (c.kind === "toggle") return v ? "On" : "Off";
  if (c.kind === "slider") return `${v}${c.unit}`;
  return c.options.find(([x]) => x === v)?.[1] ?? String(v);
}

export type Filter = "all" | "change" | "read" | "none";

/** "Not offered" also lists the retrofits that need parts: neither can be changed here. */
export function searchFeatures(filter: Filter, query: string, list: readonly Feature[] = FEATURES): Feature[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return list.filter((f) => {
    if (filter === "change" && f.status !== "sim") return false;
    if (filter === "read" && f.status !== "read") return false;
    if (filter === "none" && f.status !== "none" && f.status !== "hardware") return false;
    const text = `${f.name} ${f.does} ${f.module ?? ""} ${GROUPS.find((g) => g.id === f.group)?.label ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** What a review shows: one line per setting, and one per service item rather than per stored number. */
export function changeLines(car: Values, changes: Values, today = todayDay()): { id: string; name: string; from: string; to: string }[] {
  const next = { ...car, ...changes };
  const services = SERVICE_ITEMS.filter((s) => Object.keys(changes).some((k) => k.startsWith(`${s.id}.`)));
  return [
    ...Object.entries(changes).filter(([id]) => !isServiceKey(id)).map(([id, v]) => ({ id, name: feature(id)?.name ?? id, from: valueLabel(id, car[id]!), to: valueLabel(id, v) })),
    ...services.map((s) => ({ id: s.id, name: s.name, from: serviceState(s, car, today).text, to: serviceState(s, next, today).text })),
  ];
}

export interface Section {
  key: string;
  title: string;
  items: Feature[];
}

/**
 * Splits a list under its headings, in page order and then heading order. Empty headings are left out.
 * With `withPage` (search results from many pages) each heading names its page too.
 */
export function sectionsOf(list: readonly Feature[], withPage = false): Section[] {
  const out: Section[] = [];
  for (const g of GROUPS) {
    const mine = list.filter((f) => f.group === g.id);
    const names = SECTIONS[g.id];
    if (mine.length === 0) continue;
    if (!names) {
      out.push({ key: g.id, title: g.label, items: mine });
      continue;
    }
    for (const name of names) {
      const items = mine.filter((f) => f.section === name);
      if (items.length) out.push({ key: `${g.id}/${name}`, title: withPage ? `${g.label}: ${name}` : name, items });
    }
  }
  return out;
}
