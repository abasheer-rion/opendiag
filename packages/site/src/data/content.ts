// All page copy that is not a table. Written for this site. Nothing here claims real-world testing.

export const REPO = "https://github.com/abasheer-rion/opendiag";
export const BLOB = `${REPO}/blob/main`;

export type TileId = "faults" | "modules" | "live" | "vehicle" | "readiness" | "backups" | "report" | "link";

export interface Feature {
  id: TileId;
  title: string;
  line: string;
  info: string;
}

export const FEATURES: readonly Feature[] = [
  { id: "faults", title: "Read faults", line: "Stored codes with plain meanings.", info: "Reads stored fault codes plus the snapshot taken when they set. Meanings come from an offline list. Maker-specific meanings for BMW, Toyota and Mercedes are only partly covered." },
  { id: "live", title: "Live data", line: "Pick gauges, record to CSV.", info: "Choose the gauges you care about. Each value shows how old it is, and old values are labelled stale instead of looking fresh." },
  { id: "report", title: "Health report", line: "One page to save or share.", info: "A summary of faults, readiness and vehicle details as text or a web page. The VIN is hidden unless you choose to include it." },
  { id: "modules", title: "Module scan", line: "List the control units.", info: "Lists each control unit and its fault count. A module that will not report faults is marked unreadable, not healthy." },
  { id: "vehicle", title: "Vehicle order", line: "The car's factory option list.", info: "Reads the order stored in the car and summarises it. Works with a VIN decode for maker and year, and a chassis guess." },
  { id: "backups", title: "Coding backup", line: "Back up and compare. Simulator only so far.", info: "Saves a copy of a module's coding so you can inspect it and compare two copies. OpenDiag cannot write coding back to a car." },
  { id: "readiness", title: "Ready check", line: "Emission monitors at a glance.", info: "Shows which readiness monitors have finished, which is useful before an inspection." },
  { id: "link", title: "Connection doctor", line: "Find out why it will not connect.", info: "Checks the link step by step and searches the network for adapters, so you can see where it breaks." },
];

export interface Step {
  title: string;
  line: string;
}

export const STEPS: readonly Step[] = [
  { title: "Get an adapter", line: "A supported one, see below." },
  { title: "Connect", line: "Plug into the car, join it from your computer." },
  { title: "Read", line: "Faults, live data, a report. The app changes nothing." },
];

export interface Adapter {
  name: string;
  line: string;
  status: string;
  info: string;
}

export const ADAPTERS: readonly Adapter[] = [
  { name: "ENET (HSFZ) WiFi", line: "BMW ethernet-style link to the car's gateway.", status: "Simulator only", info: "Tested against our own fake gateway. Never tried on a real BMW." },
  { name: "DoIP", line: "Diagnostics over IP on newer cars.", status: "Simulator only", info: "Tested against our own fake gateway. Never tried on a real car." },
  { name: "ELM327 WiFi or Bluetooth", line: "Common low-cost OBD-II adapters.", status: "Fake adapter only", info: "Tested against a fake adapter. Real ones vary a lot in quality, and none has been tried." },
  { name: "OBDLink CX (Bluetooth LE)", line: "Bluetooth Low Energy adapter.", status: "Fake device only", info: "Tested against a fake device. No real adapter has been tried." },
];

export interface Faq {
  q: string;
  a: string;
}

export const FAQS: readonly Faq[] = [
  { q: "Does it work on my car?", a: "Unknown. Nothing has been tried on a real car or a real adapter yet. The car list shows what we expect, with how sure we are." },
  { q: "Can it change my car?", a: "The app cannot write coding. The command-line tool can clear fault codes when you ask it to. None of this has run on a real car, so use it at your own risk." },
  { q: "Is it free?", a: "Yes. It is open source under the Apache-2.0 licence." },
  { q: "Which adapter should I buy?", a: "We cannot say yet. The four kinds we support are listed above, and none has been tried on hardware. Wait for a report from someone who has." },
  { q: "Does it send my VIN anywhere?", a: "Not unless you ask for the optional online VIN lookup in the command-line tool. That sends part of the VIN, never the serial number, and shows the exact address first." },
  { q: "Why mostly BMW?", a: "The vehicle tables start with BMW. Fault meanings for Toyota and Mercedes-Benz are partly covered." },
  { q: "I tried it on a car. What now?", a: "Open an issue on GitHub with the adapter, the car and what happened. Never include the VIN. A row on the tested table turns to yes only after such a report." },
];

export interface Platform {
  name: string;
  state: string;
}

export const PLATFORMS: readonly Platform[] = [
  { name: "Mac", state: "First target. No release yet." },
  { name: "Windows", state: "After the Mac app." },
  { name: "Phone", state: "Later." },
];

export const BUILD_STEPS = `git clone ${REPO}.git
cd opendiag
pnpm install
pnpm desktop:dev`;
