// The document vault's rules: limits, checks on what was stored, the export and the simulated fault
// report. Pure, so it can be tested; the browser storage is in db.ts.
import { ENGINE_MEMORY, INFO_MEMORY, PENDING, PERMANENT } from "./faults.ts";

export const MAX_FILE = 10 * 1024 * 1024;
export const MAX_TOTAL = 100 * 1024 * 1024;
export const MAX_DOCS = 200;
export const TAGS = ["Log", "Error report", "Scan report", "Service", "Invoice", "Photo", "Other"] as const;
export type Tag = (typeof TAGS)[number];

export interface Doc {
  id: string;
  /** File name, cleaned. */
  name: string;
  title: string;
  note: string;
  /** YYYY-MM-DD. */
  date: string;
  tag: Tag;
  added: string;
  blob: Blob;
}

export const newId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

export function isDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s);
}

export const localDate = (now = new Date()): string => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;

/** A name fit for a download: no paths, control or direction characters, never empty. */
export function cleanName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩<>:"|?*]/g, "").replace(/^[.\s]+/, "").trim();
  if (clean.length <= 120) return clean || "file";
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(clean)?.[0] ?? "";
  return clean.slice(0, 120 - ext.length) + ext;
}

/** Why a file cannot be added, or nothing. */
export function refuse(file: { name: string; size: number }, have: readonly { blob: { size: number } }[]): string | undefined {
  if (file.size === 0) return `${cleanName(file.name)} is empty.`;
  if (file.size > MAX_FILE) return `${cleanName(file.name)} is over ${formatSize(MAX_FILE)}.`;
  if (have.length >= MAX_DOCS) return `The vault holds ${MAX_DOCS} files at most.`;
  if (have.reduce((n, d) => n + d.blob.size, file.size) > MAX_TOTAL) return `The vault is full (${formatSize(MAX_TOTAL)}).`;
  return undefined;
}

export const formatSize = (n: number): string => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MB`);

const IMAGE_TYPES: Readonly<Record<string, string>> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
const TEXT_EXT = new Set(["txt", "log", "csv", "json", "xml", "md", "ini", "html", "htm", "svg", "trc", "asc"]);
const ext = (name: string) => /\.([^.]+)$/.exec(name.toLowerCase())?.[1] ?? "";

/**
 * How a file may be shown in the page: as a picture, as plain text (markup included, shown as its
 * source), or not at all. The type comes from the name, never from what the file claims to be.
 */
export function viewKind(name: string): { kind: "image"; type: string } | { kind: "text" } | { kind: "none" } {
  const e = ext(name);
  if (Object.hasOwn(IMAGE_TYPES, e)) return { kind: "image", type: IMAGE_TYPES[e]! };
  return TEXT_EXT.has(e) ? { kind: "text" } : { kind: "none" };
}

export function guessTag(name: string): Tag {
  const e = ext(name);
  if (Object.hasOwn(IMAGE_TYPES, e)) return "Photo";
  if (e === "log" || e === "trc") return "Log";
  if (/scan|report/i.test(name)) return "Scan report";
  if (/error|fault|dtc/i.test(name)) return "Error report";
  if (/invoice|receipt/i.test(name)) return "Invoice";
  return "Other";
}

export function makeDoc(name: string, blob: Blob, now = new Date(), tag?: Tag): Doc {
  const clean = cleanName(name);
  return { id: newId(), name: clean, title: clean, note: "", date: localDate(now), tag: tag ?? guessTag(clean), added: now.toISOString(), blob };
}

/** A stored record, or nothing when it is damaged. */
export function readDoc(x: unknown): Doc | undefined {
  const d = x as Partial<Doc> | null;
  if (!d || typeof d.id !== "string" || typeof d.name !== "string" || typeof d.title !== "string" || typeof d.note !== "string") return undefined;
  if (!isDate(d.date) || typeof d.added !== "string" || !(d.blob instanceof Blob)) return undefined;
  return { id: d.id, name: cleanName(d.name), title: d.title, note: d.note, date: d.date, tag: TAGS.includes(d.tag as Tag) ? (d.tag as Tag) : "Other", added: d.added, blob: d.blob };
}

export function searchDocs(docs: readonly Doc[], query: string): Doc[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return docs
    .filter((d) => {
      const text = `${d.title} ${d.name} ${d.note} ${d.tag} ${d.date}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => b.date.localeCompare(a.date) || b.added.localeCompare(a.added));
}

async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Everything in one JSON file, the files as base64. */
export async function exportVault(docs: readonly Doc[], serviceLog: readonly unknown[], now = new Date()): Promise<string> {
  const documents = [];
  for (const { blob, ...meta } of docs) documents.push({ ...meta, size: blob.size, base64: await base64(blob) });
  return JSON.stringify({ type: "opendiag-vault", version: 1, exported: now.toISOString(), documents, serviceLog }, null, 2);
}

export function faultReport(vin: string, now = new Date()): string {
  const lists = [["Engine memory", ENGINE_MEMORY], ["Information memory", INFO_MEMORY], ["Permanent", PERMANENT], ["Pending", PENDING]] as const;
  return [
    "SIMULATED fault report. Made-up data, not read from a real car.",
    `Car: 2017 BMW 320i (simulated), VIN ${vin}`,
    `Saved: ${now.toISOString()}`,
    ...lists.flatMap(([name, list]) => ["", name, ...list.flatMap((f) => [`  ${f.code}  ${f.text}`, ...(f.freeze ?? []).map(([k, v]) => `    ${k}: ${v}`)])]),
    "",
  ].join("\n");
}

/** The size that fits inside max by max, never enlarged. */
export function fitSize(width: number, height: number, max: number): [number, number] {
  const k = Math.min(1, max / Math.max(width, height));
  return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))];
}
