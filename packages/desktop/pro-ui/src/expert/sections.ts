// The tab bar: seven fixed screens, each with a plain name first and the German term second. Pure data and two small
// rules, no React, so the same list runs in the window and on plain Node in the tests. Every tab only chooses where to look.
import { addressOfId } from "./model.ts";

export interface Section {
  id: "faults" | "live" | "coding" | "raw" | "scan" | "link" | "rules";
  /** The plain name, shown first. */
  word: string;
  /** The German term, shown small under it and in the tooltip. */
  de: string;
  /** One line for the tooltip: what the tab is for. */
  about: string;
  /** Faults, live values, coding and raw frames belong to one module. They need one chosen. */
  needsModule: boolean;
  /** The F-key that opens it. Still bound, no longer drawn. */
  fn: number;
  /** The node it opens: a fixed id, or the leaf under the chosen module. */
  node: string;
}

export const SECTIONS: readonly Section[] = [
  { id: "faults", word: "Faults", de: "Fehlerspeicher", about: "Stored fault codes of one module", needsModule: true, fn: 4, node: "faults" },
  { id: "live", word: "Live values", de: "Istwerte", about: "Values a module reports right now", needsModule: true, fn: 5, node: "live" },
  { id: "coding", word: "Coding", de: "Codierung", about: "Coding bytes of one module, look only", needsModule: true, fn: 6, node: "coding" },
  { id: "raw", word: "Raw frames", de: "Rohdaten", about: "Ask one module one frame, see every reply", needsModule: true, fn: 9, node: "raw" },
  { id: "scan", word: "Scan", de: "Verbau", about: "Which modules answered on this car", needsModule: false, fn: 3, node: "modules:scan" },
  { id: "link", word: "Link", de: "Verbindung", about: "How this window is connected to the car", needsModule: false, fn: 2, node: "link:profile" },
  { id: "rules", word: "Rules", de: "Ignorieren", about: "What this window hides or does not read", needsModule: false, fn: 8, node: "work:rules" },
];

/** The tab an open node belongs to, if it is one of the seven. The other nodes (identity, jobs, backups) get a tab of their own. */
export function sectionOf(id: string | undefined): Section | undefined {
  if (!id) return undefined;
  if (id === "modules:scan") return SECTIONS.find((s) => s.id === "scan");
  if (id === "link:profile") return SECTIONS.find((s) => s.id === "link");
  if (id === "work:rules") return SECTIONS.find((s) => s.id === "rules");
  if (addressOfId(id) === undefined) return undefined;
  const leaf = id.split(":")[2];
  return SECTIONS.find((s) => s.needsModule && s.node === leaf);
}

/** The module an open tab belongs to, as its tree id such as `mod:40`. */
export const moduleOfTab = (id: string | undefined): string | undefined => (id && addressOfId(id) !== undefined ? id.split(":").slice(0, 2).join(":") : undefined);

export interface Heading {
  title: string;
  about: string;
}

const HEADINGS: Record<string, Heading> = {
  faults: { title: "Faults", about: "The fault codes this module has stored. Reading them clears nothing. Select a code for details." },
  live: { title: "Live values", about: "What this module reports right now. Press r to read the list." },
  coding: { title: "Coding", about: "This module's settings, byte by byte. Look only: a draft made here is never sent to the car." },
  raw: { title: "Raw frames", about: "Ask this module one read request and see the exact bytes it sends back." },
  identity: { title: "Module identity", about: "What this module is and whether it answered." },
  srs: { title: "Airbag investigation", about: "Reads the airbag module's codes and explains them. Look only." },
  module: { title: "Module overview", about: "A summary of this module. Open a tab above to look closer." },
  "modules:scan": { title: "Module scan", about: "Which of the car's computers answered. No answer does not mean no faults." },
  "link:profile": { title: "Connection", about: "How this window reaches the car, and whether the link is healthy." },
  "link:trace": { title: "Frame log details", about: "How many messages are kept, and whether the record is intact." },
  "car:identity": { title: "This car", about: "VIN, adapter, battery and how many modules were found." },
  "work:jobs": { title: "Jobs", about: "What is running now. Jobs are started from Simple, not from here." },
  "work:backups": { title: "Backups", about: "Saved copies made before changes, and whether each still checks out." },
  "work:history": { title: "History", about: "Earlier scans of this car, from files on this computer." },
  "work:sources": { title: "Data sources", about: "Where the names and fault texts come from, and how far to trust them." },
  "work:rules": { title: "Rules", about: "Tidy this window: hide rows you do not care about, or stop asking the car for them." },
};

/** The plain heading and one line drawn above a pane. None for a node with nothing built. */
export function headingFor(id: string): Heading | undefined {
  if (addressOfId(id) === undefined) return HEADINGS[id];
  return HEADINGS[id.split(":")[2] ?? "module"];
}
