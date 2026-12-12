// All page copy that is not a table. Written for this site. Nothing here claims real-world testing.

export const REPO = "https://github.com/abasheer-rion/opendiag";
export const BLOB = `${REPO}/blob/main`;

export type TileId = "faults" | "modules" | "live" | "vehicle" | "readiness" | "backups" | "report" | "link";

export interface Feature {
  id: TileId;
  title: string;
  info: string;
}

export const FEATURES: readonly Feature[] = [
  { id: "faults", title: "Read faults", info: "Reads stored fault codes plus the snapshot taken when they set. Meanings come from an offline list. Maker-specific meanings for BMW, Toyota and Mercedes are only partly covered." },
  { id: "live", title: "Live data", info: "Choose the gauges you care about. Each value shows how old it is, and old values are labelled stale instead of looking fresh." },
  { id: "report", title: "Health report", info: "A summary of faults, readiness and vehicle details as text or a web page. The VIN is hidden unless you choose to include it." },
  { id: "modules", title: "Module scan", info: "Lists each control unit and its fault count. A module that will not report faults is marked unreadable, not healthy." },
  { id: "vehicle", title: "Vehicle order", info: "Reads the order stored in the car and summarises it. Works with a VIN decode for maker and year, and a chassis guess." },
  { id: "backups", title: "Coding backup", info: "Saves a copy of a module's coding so you can inspect it and compare two copies. OpenDiag cannot write coding back to a car." },
  { id: "readiness", title: "Ready check", info: "Shows which readiness monitors have finished, which is useful before an inspection." },
  { id: "link", title: "Connection doctor", info: "Checks the link step by step and searches the network for adapters, so you can see where it breaks." },
];

export interface Adapter {
  name: string;
  status: string;
  info: string;
}

export const ADAPTERS: readonly Adapter[] = [
  { name: "ENET (HSFZ) WiFi", status: "Simulator only", info: "Tested against our own fake gateway. Never tried on a real BMW." },
  { name: "DoIP", status: "Simulator only", info: "Tested against our own fake gateway. Never tried on a real car." },
  { name: "ELM327 WiFi or Bluetooth", status: "Fake adapter only", info: "Tested against a fake adapter. Real ones vary a lot in quality, and none has been tried." },
  { name: "OBDLink CX (Bluetooth LE)", status: "Fake device only", info: "Tested against a fake device. No real adapter has been tried." },
];

export interface Faq {
  q: string;
  a: string;
}

export const FAQS: readonly Faq[] = [
  { q: "Does it work on my car?", a: "Unknown. Nothing has been tried on a real car yet." },
  { q: "Can it change my car?", a: "The app cannot write coding. The command-line tool can clear fault codes when asked." },
  { q: "Is it free?", a: "Yes. Apache-2.0." },
  { q: "Does it send my VIN anywhere?", a: "No, unless you use the optional online lookup. It shows the address first." },
  { q: "I tried it on a car.", a: "Open a GitHub issue with the adapter, car and result. Leave out the VIN." },
];

export const BUILD_STEPS = `git clone ${REPO}.git
cd opendiag
pnpm install
pnpm desktop:dev`;
