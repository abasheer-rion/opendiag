// Every address in the web app: #page or #page/part. Pure, so reload, back and shared links all agree.
import { FEATURES, GROUPS, type GroupId } from "../coding/catalogue.ts";

export const SETTINGS_SECTIONS = [["units", "Units"], ["your-car", "Your car"], ["appearance", "Appearance"], ["pages", "Pages"], ["data", "Data on this device"], ["about", "About"]] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number][0];
export const ACCOUNT_TABS = [["profile", "Profile"], ["security", "Security"], ["cars", "Your cars"], ["privacy", "Privacy and data"]] as const;
export type AccountTab = (typeof ACCOUNT_TABS)[number][0];

/** Older Library addresses named a tab. They still open the Library. */
export const LIBRARY_TABS = [["cars", "Cars"], ["issues", "Common issues"], ["words", "Words"], ["guides", "How to"]] as const;
/** What follows `#library/` for one entry: its kind, then its name. */
export const LIBRARY_ENTRY = /^(word|car|issue|guide)\/[a-z0-9][a-z0-9-]*$/;

const EXTRA = { "add-car": "Add a car", connect: "Connect a car", demo: "Try the demo" } as const;
export type Page = GroupId | keyof typeof EXTRA | "missing";
export interface Route {
  page: Page;
  /** A settings section, account tab, feature or saved scan. */
  part?: string;
}

const known = (page: string, part: string): boolean => {
  if (page === "settings") return SETTINGS_SECTIONS.some(([id]) => id === part);
  if (page === "account") return ACCOUNT_TABS.some(([id]) => id === part);
  if (page === "library") return LIBRARY_TABS.some(([id]) => id === part) || LIBRARY_ENTRY.test(part);
  // Scans live in the browser, so the Scan page says whether it has this one.
  if (page === "scan") return /^[\w-]{1,64}$/.test(part);
  return FEATURES.some((f) => f.group === page && f.id === part);
};

/** `start` is the page for an address that names none. `pages` are the ones this app has. */
export function parseRoute(hash: string, start = "overview", pages: readonly { id: GroupId }[] = GROUPS): Route {
  let text = hash.replace(/^#/, "");
  // The sign-in service can answer a bad email link with its own words after the #.
  if (/^(error|access_token)\w*=/.test(text)) text = "";
  const [name = "", ...tail] = (text || start).split("/");
  // The Library's entries are two parts deep: #library/word/dtc. A slash with nothing after it is the index.
  const part = name === "library" && tail.length === 2 ? tail.join("/") : tail[0];
  const rest = name === "library" && tail.length === 2 ? [] : tail.slice(1);
  if (name === "library" && tail.length === 1 && tail[0] === "") return pages.some((p) => p.id === "library") ? { page: "library" } : { page: "missing" };
  if (rest.length) return { page: "missing" };
  if (Object.hasOwn(EXTRA, name)) return part ? { page: "missing" } : { page: name as keyof typeof EXTRA };
  const page = pages.find((p) => p.id === name)?.id;
  if (!page || (part !== undefined && !known(page, part))) return { page: "missing" };
  return part === undefined ? { page } : { page, part };
}

/** The document title for an address. `detail` names a part only the page knows, such as a scan's date. */
export function pageTitle({ page, part }: Route, detail?: string, app = "OpenDiag"): string {
  if (page === "missing") return `Page not found - ${app}`;
  const label = Object.hasOwn(EXTRA, page) ? EXTRA[page as keyof typeof EXTRA] : GROUPS.find((g) => g.id === page)!.label;
  const name = detail ?? [...SETTINGS_SECTIONS, ...ACCOUNT_TABS, ...LIBRARY_TABS].find(([id]) => id === part && (page === "settings" || page === "account" || page === "library"))?.[1]
    ?? FEATURES.find((f) => f.id === part && f.group === page)?.name;
  return [name, label, app].filter(Boolean).join(" - ");
}
