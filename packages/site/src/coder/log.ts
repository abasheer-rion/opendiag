// The owner's own service log, for their real car: what was entered, checked, and the CSV export.
import { isDate } from "./vault.ts";

export interface LogEntry {
  id: string;
  date: string;
  km?: number;
  what: string;
  cost?: number;
  note: string;
  /** A file in the vault. */
  docId?: string;
}

export interface LogForm {
  date: string;
  km: string;
  what: string;
  cost: string;
  note: string;
  docId: string;
}

const MAX_KM = 2_000_000;
const MAX_COST = 10_000_000;

export function checkEntry(form: LogForm, id: string): { entry: LogEntry } | { error: string } {
  const what = form.what.trim();
  if (!isDate(form.date)) return { error: "Pick a date." };
  if (!what) return { error: "Say what was done." };
  const kmText = form.km.replace(/[,\s]/g, "");
  if (kmText && !/^\d+$/.test(kmText)) return { error: "Mileage is a whole number of km." };
  const costText = form.cost.trim().replace(",", ".");
  if (costText && !/^\d+(\.\d{1,2})?$/.test(costText)) return { error: "Cost is a number, such as 120 or 89.50." };
  if (Number(kmText) > MAX_KM || Number(costText) > MAX_COST) return { error: "That number is too large." };
  return {
    entry: {
      id,
      date: form.date,
      ...(kmText ? { km: Number(kmText) } : {}),
      what: what.slice(0, 120),
      ...(costText ? { cost: Number(costText) } : {}),
      note: form.note.trim().slice(0, 1000),
      ...(form.docId ? { docId: form.docId } : {}),
    },
  };
}

export function readEntry(x: unknown): LogEntry | undefined {
  const e = x as Partial<LogEntry> | null;
  if (!e || typeof e.id !== "string" || !isDate(e.date) || typeof e.what !== "string" || typeof e.note !== "string") return undefined;
  const num = (n: unknown) => n === undefined || (typeof n === "number" && Number.isFinite(n) && n >= 0);
  if (!num(e.km) || !num(e.cost) || (e.docId !== undefined && typeof e.docId !== "string")) return undefined;
  return e as LogEntry;
}

export const sortLog = (list: readonly LogEntry[]): LogEntry[] => [...list].sort((a, b) => b.date.localeCompare(a.date) || (b.km ?? 0) - (a.km ?? 0));

/** A spreadsheet runs a cell that starts like a formula, so those get a leading quote mark. */
export function csvCell(value: string | number | undefined): string {
  const s = String(value ?? "");
  const risky = /^[\s\u0000-\u001f]*[=+\-@＝＋－＠]|^[\t\r\n]/.test(s);
  return `"${(risky ? `'${s}` : s).replaceAll('"', '""')}"`;
}

export function toCsv(list: readonly LogEntry[], docName: (id: string) => string | undefined): string {
  const rows = [
    ["Date", "Mileage (km)", "What", "Cost", "Note", "Document"],
    ...sortLog(list).map((e) => [e.date, e.km, e.what, e.cost, e.note, e.docId ? docName(e.docId) : undefined]),
  ];
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
