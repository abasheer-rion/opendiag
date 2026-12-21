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
