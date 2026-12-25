// The Library's lists and searches. Pure, so tests run them without a browser.
import { linkLabel, yearsLabel, type Chassis } from "../../lib/cars.ts";
import { glossaryWords, type Word } from "../coding/glossary.ts";
import { FEATURED, GUIDES, guideFor, stepText, type Guide } from "./guides.ts";
import { LIBRARY_ENTRY } from "../shell/route.ts";
import { systemName, SYSTEMS, type SystemId } from "./systems.ts";
import { WORD_PAGES, WORD_TOPICS } from "./words.ts";

/** One row of the common-issues list. Built from our own data files and never edited by hand. */
export interface Issue {
  /** Unique: make, code and unit address. */
  id: string;
  /** "standard" rows are the same on every make. */
  make: "bmw" | "mercedes" | "toyota" | "standard";
  code: string;
  /** BMW only: the control unit the code belongs to. */
  address?: string;
  text: string;
  /** Which part of the car it belongs to, worked out when the file is built. */
  system: SystemId;
  note?: string;
  /** Where the line came from, as a short plain label. */
  source: string;
  confidence: "low" | "medium" | "high";
  /** NHTSA bulletin numbers or web addresses the row rests on. */
  refs: string[];
}

export const MAKE_LABEL: Record<Issue["make"], string> = { bmw: "BMW", mercedes: "Mercedes-Benz", toyota: "Toyota", standard: "Standard codes" };
export const MAKE_OPTIONS = [["all", "All makes"], ["bmw", "BMW"], ["mini", "MINI"], ["mercedes", "Mercedes-Benz"], ["toyota", "Toyota"], ["standard", "Standard codes"]] as const;
export type MakeFilter = (typeof MAKE_OPTIONS)[number][0];

/** The source names in our data files, said in plain words. Names of outside projects stay in THIRD_PARTY_NOTICES. */
export const SOURCE_LABEL: Record<string, string> = {
  "own-words": "Written by OpenDiag",
  caruspex: "Imported from an open-licence list",
  "bmw-enet-diag": "Imported from an open-licence list",
};
export const sourceLabel = (source: string): string => SOURCE_LABEL[source] ?? "Source not named";

export const CONFIDENCE_WORD = { low: "Low confidence", medium: "Medium confidence", high: "High confidence" } as const;

export function bulletinLink(ref: string): { label: string; href?: string } {
  return /^https:\/\//.test(ref) ? { label: "NHTSA bulletin", href: ref } : { label: `NHTSA bulletin ${ref}` };
}

// ---- Cars ----

export interface CarRow extends Omit<Chassis, "years"> {
  brand: string;
  /** "2012 to 2019". */
  years: string;
  link: string;
  /** What OpenDiag does for this car, in plain words. */
  support: string;
  /** Coding page to open, if the car has any. */
  page?: string;
}

/** Chassis codes the coding pages were written for. Everything else reads only. */
const CODING_CAR = "F30";
const DEMO_CAR = "F80";

export function supportOf(code: string): { text: string; page?: string } {
  if (code === CODING_CAR) return { text: "Coding pages are written for this car. They run on a simulated car, not a real one.", page: "#lighting" };
  if (code === DEMO_CAR) return { text: "The demo car. Reading and coding run on a simulated car.", page: "#demo" };
  return { text: "Reading faults and live values over an adapter. No coding pages yet. Not tried on a real car." };
}

export function carRows(cars: readonly Chassis[]): CarRow[] {
  return cars.map((c) => {
    const s = supportOf(c.code);
    return { ...c, brand: c.brand ?? "BMW", years: yearsLabel(c.years), link: linkLabel(c.transport), support: s.text, ...(s.page ? { page: s.page } : {}) };
  });
}


// ---- Entries: one page each, all built to the same shape ----

export type Kind = "word" | "car" | "issue" | "guide";
export const KINDS: readonly Kind[] = ["word", "car", "issue", "guide"];
export const KIND_LABEL: Record<Kind, string> = { word: "Words", car: "Cars", issue: "Common issues", guide: "How-to guides" };

export interface Source { label: string; href?: string }

export interface Entry {
  kind: Kind;
  /** Lowercase letters, digits and dashes. Unique within its kind. */
  slug: string;
  /** "word/dtc": the end of the page's address. */
  key: string;
  /** The name on a card and in a link. */
  title: string;
  /** The big title on the entry's own page. */
  heading: string;
  /** The tag under the heading. */
  topic: string;
  /** The heading of the section this entry is listed under. */
  group: string;
  /** Cards show this, cut short. */
  excerpt: string;
  /** "In simple words". */
  simple: string;
  /** "Think of it like this". Left out when we have no honest comparison. */
  like?: string;
  /** "The precise version", one paragraph each. */
  precise: string[];
  /** Guides: the steps, shown as a numbered list in the precise version. */
  steps?: string[];
  /** Guides: extra headed lists after the steps. */
  parts?: { heading: string; lines: string[] }[];
  note?: string;
  sources: Source[];
  /** Keys of other entries that are always there: words, cars and guides. */
  related: string[];
  /** What the search looks in, lowercase. */
  find: string;
  /** Issue code or chassis code, for ranking an exact match first. */
  code?: string;
  make?: "bmw" | "mini" | "mercedes" | "toyota" | "standard";
  /** The closing card. */
  cta: { title: string; text: string; label: string; href: string };
}

export const entryKey = (kind: Kind, slug: string): string => `${kind}/${slug}`;
export const entryHref = (e: Pick<Entry, "key">): string => `#library/${e.key}`;
export const slugOf = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** What follows `#library/`: nothing or a section name (the index), or a kind and a slug (an entry). */
export function parseEntryPart(part: string | undefined): { kind: Kind; slug: string } | undefined {
  if (!part || !LIBRARY_ENTRY.test(part)) return undefined;
  const [kind, slug] = part.split("/") as [Kind, string];
  return { kind, slug };
}

const BROWSE = { title: "Keep exploring", text: "Every entry in the Library has a plain explanation, a comparison and a precise version.", label: "Back to the Library", href: "#library" } as const;

const sentence = (t: string): string => (/[.!?]$/.test(t.trim()) ? t.trim() : `${t.trim()}.`);
const upFirst = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

/** One line of the excerpt: first sentence only when it is long. */
const WORD_KIND_TOPIC: Record<Word["kind"], string> = { Term: "Term", "Coding feature": "Coding feature", "Service item": "Service item" };

export function wordEntries(words: readonly Word[]): Entry[] {
  return words.flatMap((w): Entry[] => {
    const p = WORD_PAGES[w.id];
    if (!p) return [];
    return [{
      kind: "word", slug: w.id, key: entryKey("word", w.id), title: w.title, heading: p.heading ?? `What is ${w.title}?`, topic: p.topic, group: p.topic,
      excerpt: p.simple, simple: p.simple, like: p.like, precise: [p.precise], sources: [],
      related: p.related.map((r) => entryKey("word", r)),
      find: `${w.title} ${p.simple} ${p.topic} ${WORD_KIND_TOPIC[w.kind]}`.toLowerCase(),
      cta: w.href
        ? { title: "See it in the app", text: `${w.title} is used on a page of OpenDiag.`, label: "Open the page", href: w.href }
        : BROWSE,
    }];
  });
}

/** The groups cars are listed under, in order. */
const CAR_GROUPS = ["BMW E-series", "BMW F-series", "BMW G-series", "BMW, other families", "MINI R-series", "MINI F-series", "MINI, other families"] as const;
export function carGroup(brand: string, code: string): string {
  const letter = code.charAt(0).toUpperCase();
  const name = `${brand} ${letter}-series`;
  return (CAR_GROUPS as readonly string[]).includes(name) ? name : `${brand}, other families`;
}

const CAR_LIKE = "Like the generation number of a phone range: the cars in it share a basic design, even though trims and engines differ.";
const listOf = (items: readonly string[]): string => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

export function carEntries(rows: readonly CarRow[], demo = false): Entry[] {
  return rows.map((c): Entry => {
    const slug = slugOf(c.code);
    const confidence = c.confidence === "high" ? "Confidence: high." : c.confidence === "medium"
      ? "Confidence: medium. Public sources mostly agree, but nobody has checked this on a real car yet."
      : "Confidence: low. Years and models come from public lists that sometimes disagree, and nobody has checked this on a real car.";
    const group = carGroup(c.brand, c.code);
    const engines = c.engineFamilies.length > 0 ? ` Engines used include ${listOf(c.engineFamilies)}.` : "";
    const hidden = demo && c.page === "#demo";
    return {
      kind: "car", slug, key: entryKey("car", slug), title: `${c.code}: ${c.models.join(", ")}`, heading: `${c.code}: what OpenDiag knows`, topic: group, group,
      excerpt: `${c.brand}, built ${c.years}.${engines}`,
      simple: `${c.code} is the ${c.brand} name for the ${listOf(c.models)}. Built ${c.years}.${engines} ${c.support}`,
      like: CAR_LIKE,
      precise: [
        `Make: ${c.brand}. Chassis code: ${c.code}. Models: ${c.models.join(", ")}. Years: ${c.years}.${c.engineFamilies.length > 0 ? ` Engine families: ${c.engineFamilies.join(", ")}.` : ""}`,
        c.link === "Not known" ? "How a computer reaches this car is not known." : `Link to the car: ${c.link}. It is an Ethernet link, which a web page cannot open.`,
        confidence,
        c.support,
      ],
      sources: [{ label: "Public chassis and engine lists, restated in our own words" }],
      related: [entryKey("word", "chassis"), entryKey("word", "confidence"), entryKey("word", "vin"), entryKey("word", "simulated")],
      find: [c.code, c.brand, ...c.models, ...c.engineFamilies, group].join(" ").toLowerCase(),
      code: c.code,
      make: c.brand === "MINI" ? "mini" : "bmw",
      cta: c.page && !hidden
        ? { title: c.page === "#demo" ? "Try this car" : "Try the coding pages", text: c.page === "#demo" ? "The demo car runs on a simulated car." : "The coding pages for this car run on a simulated car.", label: c.page === "#demo" ? "Try the demo" : "Open coding", href: c.page }
        : demo ? BROWSE : { title: "Read this car", text: "You can read faults and live values over an adapter. Not tried on a real car yet.", label: "Connect a car", href: "#connect" },
    };
  });
}

/** One honest comparison for each system an issue can belong to. */
const ISSUE_LIKE: Record<SystemId, string> = {
  engine: "Like a note from the engine room: it says which machine looked wrong, not which part to replace.",
  brakes: "Like a note from the wheels: it says where the car felt something odd, not what is broken.",
  airbags: "Like a flag on a fire alarm panel: it says the alarm is not sure of itself, and a person has to look.",
  body: "Like a note from the caretaker: it says which door or light is misbehaving, not why.",
  display: "Like an error shown on a screen: it names the area that complained, and the cause can be elsewhere.",
  network: "Like a phone line that crackles: it says two units are not talking clearly, not which one is at fault.",
  other: "Like a note in a logbook: it says where to look first, not what to replace.",
};

export function issueEntries(issues: readonly Issue[]): Entry[] {
  return issues.map((i): Entry => {
    const slug = slugOf(i.id);
    const system = systemName(i.system);
    const place = i.address ? ` It comes from control unit ${i.address}.` : "";
    const confidence = i.confidence === "high" ? "Confidence: high. Not checked on a real car." : i.confidence === "medium" ? "Confidence: medium. Not checked on a real car." : "Confidence: low. This is a hint from a public list, and nobody has checked it on a real car.";
    return {
      kind: "issue", slug, key: entryKey("issue", slug), title: `${i.code}: ${i.text}`, heading: `${i.code}: ${upFirst(i.text)}`, topic: system, group: system,
      excerpt: i.note ?? `${MAKE_LABEL[i.make]}${i.address ? `, control unit ${i.address}` : ""}. ${system}.`,
      simple: `${sentence(upFirst(i.text))}${i.note ? ` ${sentence(i.note)}` : ""} It is reported by the ${system.toLowerCase()} side of the car.${place}`,
      like: ISSUE_LIKE[i.system],
      precise: [
        `Code ${i.code}${i.address ? `, control unit ${i.address}` : ""}, listed under ${MAKE_LABEL[i.make]}. Plain title: "${i.text}".`,
        `Where it comes from: ${sourceLabel(i.source)}. ${confidence}`,
        "A code points at a system, not always at the part that failed. Read it as a clue, then check the car.",
      ],
      sources: [{ label: sourceLabel(i.source) }, ...i.refs.map((r) => bulletinLink(r))],
      related: [entryKey("word", "dtc"), entryKey("word", "module"), entryKey("word", i.confidence === "low" ? "confidence" : "freeze"), ...(i.system === "engine" ? [entryKey("word", "mil")] : [])],
      find: `${i.code} ${i.text} ${i.note ?? ""} ${MAKE_LABEL[i.make]} ${system}`.toLowerCase(),
      code: i.code,
      make: i.make,
      cta: { title: "Look up another code", text: "The Library lists the codes we hold, with where each one came from.", label: "Back to the Library", href: "#library" },
    };
  });
}

/** Guides the reader may see: the demo leaves out what only the real app has. */
export function guideEntries(demo = false): Entry[] {
  return GUIDES.filter((g) => !(demo && g.real)).map((raw): Entry => {
    const g: Guide = guideFor(raw, demo);
    return {
      kind: "guide", slug: g.id, key: entryKey("guide", g.id), title: g.title, heading: g.title, topic: "How to", group: KIND_LABEL.guide,
      excerpt: g.about, simple: g.about, like: g.like,
      precise: [],
      steps: g.steps.map(stepText),
      ...(g.parts ? { parts: g.parts.map((p) => ({ heading: p.heading, lines: [...p.lines] })) } : {}),
      ...(g.note || (!demo && g.realNote) ? { note: [g.note, !demo ? g.realNote : undefined].filter(Boolean).join(" ") } : {}),
      sources: [],
      related: g.related.map((r) => entryKey("word", r)),
      find: `${g.title} ${g.about}`.toLowerCase(),
      cta: g.link ? { title: "Try it", text: `This guide uses the ${g.link[0]} page.`, label: g.link[0], href: g.link[1] } : BROWSE,
    };
  });
}

/** Everything but the issues, which load on their own. */
export function baseEntries(words: readonly Word[], cars: readonly CarRow[], demo = false): Entry[] {
  return [...wordEntries(words), ...carEntries(cars, demo), ...guideEntries(demo)];
}

export const allWords = (): Word[] => glossaryWords();

// ---- The index ----

export interface Section { kind: Kind; group: string; items: Entry[] }

const ORDER: Record<Kind, readonly string[]> = {
  word: WORD_TOPICS,
  car: CAR_GROUPS,
  issue: SYSTEMS.map(([, name]) => name),
  guide: [KIND_LABEL.guide],
};

/** The entries as sections: words by topic, cars by family, issues by system, then the guides. Empty sections are left out. */
export function sections(entries: readonly Entry[]): Section[] {
  const out: Section[] = [];
  for (const kind of KINDS) {
    const of = entries.filter((e) => e.kind === kind);
    const groups = [...new Set([...ORDER[kind], ...of.map((e) => e.group)])];
    for (const group of groups) {
      const items = of.filter((e) => e.group === group);
      if (items.length > 0) out.push({ kind, group, items });
    }
  }
  return out;
}

const terms = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);

/** Every word typed must be found. A code can be typed with or without a dash. An exact code comes first. */
export function searchEntries(list: readonly Entry[], query: string): Entry[] {
  const w = terms(query);
  if (w.length === 0) return [...list];
  const kept = list.filter((e) => w.every((x) => e.find.includes(x) || e.find.includes(x.replace(/-/g, ""))));
  const rank = (e: Entry) => (w.length === 1 && e.code?.toLowerCase() === w[0] ? 0 : w.length === 1 && e.code?.toLowerCase().startsWith(w[0]!) ? 1 : 2);
  return kept.map((e, n) => [e, n] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([e]) => e);
}

/** Cars and issues belong to a make. Words and guides belong to none, so they always stay. */
export const byMake = (list: readonly Entry[], make: MakeFilter): Entry[] => (make === "all" ? [...list] : list.filter((e) => e.make === undefined || e.make === make));

/** The three big cards at the top: our guides, under their own short titles. */
export function featuredEntries(entries: readonly Entry[]): Entry[] {
  return FEATURED.flatMap((f) => {
    const e = entries.find((x) => x.kind === "guide" && x.slug === f.id);
    return e ? [{ ...e, title: f.title, excerpt: f.about }] : [];
  });
}

/** The name an address has, before any data has loaded. Used for the page title. */
export function entryDetail(part: string | undefined): string | undefined {
  const at = parseEntryPart(part);
  if (!at) return undefined;
  if (at.kind === "word") {
    const w = allWords().find((x) => x.id === at.slug);
    return w ? (WORD_PAGES[w.id]?.heading ?? `What is ${w.title}?`) : "Entry not found";
  }
  if (at.kind === "car") return `${at.slug.toUpperCase()}: what OpenDiag knows`;
  if (at.kind === "guide") return GUIDES.find((g) => g.id === at.slug)?.title ?? "Entry not found";
  return `Issue ${at.slug.split("-").at(-1)!.toUpperCase()}`;
}
