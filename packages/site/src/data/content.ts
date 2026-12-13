// All page copy that is not a table. Written for this site. Nothing here claims real-world testing.

export const REPO = "https://github.com/abasheer-rion/opendiag";
export const BLOB = `${REPO}/blob/main`;

export const DOES = [
  { icon: "engine", title: "Faults", say: "Read and understand stored fault codes. Export a report." },
  { icon: "gauge", title: "Live data", say: "Pick your sensors, watch them and record a log." },
  { icon: "wrench", title: "Coding", say: "Not available yet. It is the next big job." },
] as const;

/** Pictures of our own web app in demo mode. */
export const SHOTS = [
  { file: "battery", say: "Battery health at a glance. Demo readings are made up.", alt: "Battery page with voltage and healthy limits" },
  { file: "features", say: "The coding list we are working towards.", alt: "List of car settings" },
] as const;

export const BRANDS = [
  { name: "BMW", status: "Main focus", say: "Modules, fault codes, live data and car list from E36 to G-series." },
  { name: "Mercedes-Benz", status: "Planned", say: "Standard engine codes and live data for now." },
  { name: "Toyota and Lexus", status: "Planned", say: "Standard engine codes and live data for now." },
] as const;

export const HELP = [
  { title: "Try it on your car", say: "Tell us your adapter, car and what happened." },
  { title: "Write code", say: "TypeScript. Web, Mac, and next Windows and phones." },
  { title: "Share knowledge", say: "Fault meanings and coding you have checked yourself." },
] as const;

export interface Faq {
  q: string;
  a: string;
}

export const FAQS: readonly Faq[] = [
  { q: "Does it work on my car?", a: "Unknown. Nothing has been tried on a real car yet." },
  { q: "Can it change my car?", a: "Not coding, not yet. The command-line tool can clear fault codes when asked." },
  { q: "Is it free?", a: "Yes. Apache-2.0." },
  { q: "Does it send my VIN anywhere?", a: "Only if you register a car to an account, or use the optional online lookup." },
  { q: "Do I need an account?", a: "No. It keeps your cars with you on other devices." },
  { q: "I tried it on a car.", a: "Open a GitHub issue with the adapter, car and result. Leave out the VIN." },
];
