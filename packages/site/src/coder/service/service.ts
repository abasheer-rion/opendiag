import { formatDistance, type Units } from "../settings/units.ts";

// Service counters of the simulated car. Intervals, mileage and dates are all made up. A reset
// writes "done at this mileage, on this day" through the same backup and verify flow as any
// other change. This is not BMW's CBS and nothing here can reach a real car.

export interface ServiceItem {
  id: string;
  name: string;
  text: string;
  km?: number;
  months?: number;
  /** The simulated car's last service: mileage and date. */
  stock: readonly [number, string];
}

export const SIM_KM = 84_200;

export const SERVICE_ITEMS: readonly ServiceItem[] = [
  { id: "svc-oil", name: "Engine oil", text: "The oil and oil filter change the car counts down to.", km: 15_000, months: 12, stock: [71_000, "2026-08-10"] },
  { id: "svc-brake-front", name: "Front brakes", text: "Front brake pads. A real car also watches a wear sensor.", km: 50_000, stock: [52_000, "2024-06-03"] },
  { id: "svc-brake-rear", name: "Rear brakes", text: "Rear brake pads. A real car also watches a wear sensor.", km: 60_000, stock: [23_000, "2022-11-18"] },
  { id: "svc-brake-fluid", name: "Brake fluid", text: "Brake fluid takes in water over time, so it is changed by date.", months: 24, stock: [60_100, "2026-09-20"] },
  { id: "svc-plugs", name: "Spark plugs", text: "The plugs that light the fuel in each cylinder.", km: 60_000, stock: [45_000, "2023-08-14"] },
  { id: "svc-microfilter", name: "Cabin filter (microfilter)", text: "Cleans the air coming into the cabin. BMW calls it the microfilter.", km: 30_000, months: 24, stock: [60_100, "2026-04-02"] },
  { id: "svc-air-filter", name: "Engine air filter", text: "Cleans the air going into the engine.", km: 45_000, months: 48, stock: [45_000, "2025-08-14"] },
  { id: "svc-check", name: "Vehicle check", text: "A general inspection of the car by date and mileage.", km: 30_000, months: 24, stock: [60_100, "2026-04-02"] },
];

export const serviceItem = (id: string): ServiceItem | undefined => SERVICE_ITEMS.find((s) => s.id === id);

const DAY = 86_400_000;
export const dayNumber = (iso: string): number => Date.parse(`${iso}T00:00:00Z`) / DAY;
export const dayIso = (day: number): string => new Date(day * DAY).toISOString().slice(0, 10);
/** Today where the user is, as a day number. */
export const todayDay = (now = new Date()): number => Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / DAY;

const kmKey = (id: string) => `${id}.km`;
const dayKey = (id: string) => `${id}.day`;
export const isServiceKey = (key: string): boolean => /\.(km|day)$/.test(key) && serviceItem(key.slice(0, key.lastIndexOf("."))) !== undefined;

export function serviceStock(): Record<string, number> {
  return Object.fromEntries(SERVICE_ITEMS.flatMap((s) => [[kmKey(s.id), s.stock[0]], [dayKey(s.id), dayNumber(s.stock[1])]]));
}

export function validServiceValue(key: string, v: unknown): boolean {
  if (!isServiceKey(key) || typeof v !== "number" || !Number.isInteger(v)) return false;
  return key.endsWith(".km") ? v >= 0 && v <= SIM_KM : v >= dayNumber("2010-01-01") && v <= dayNumber("2099-12-31");
}

/** The change a reset asks for. */
export const resetChanges = (id: string, today = todayDay()): Record<string, number> => ({ [kmKey(id)]: SIM_KM, [dayKey(id)]: today });

export interface ServiceState {
  kmLeft?: number;
  due?: string;
  daysLeft?: number;
  level: ServiceLevel;
  text: string;
}

export type ServiceLevel = "ok" | "soon" | "overdue";

/** "soon" starts this close to due. */
export const SOON_KM = 2000;
export const SOON_DAYS = 30;

/** Red once past due by distance or date, yellow when close, green otherwise. An unknown side is ignored. */
export function serviceLevel(kmLeft: number | undefined, daysLeft: number | undefined): ServiceLevel {
  if ((kmLeft !== undefined && kmLeft < 0) || (daysLeft !== undefined && daysLeft < 0)) return "overdue";
  return (kmLeft !== undefined && kmLeft <= SOON_KM) || (daysLeft !== undefined && daysLeft <= SOON_DAYS) ? "soon" : "ok";
}

/** Smaller is more urgent: overdue first, then whichever limit is closest. */
export function urgency(kmLeft: number | undefined, daysLeft: number | undefined): number {
  const level = serviceLevel(kmLeft, daysLeft);
  const near = Math.min(kmLeft === undefined ? Infinity : kmLeft / SOON_KM, daysLeft === undefined ? Infinity : daysLeft / SOON_DAYS);
  return (level === "overdue" ? -2e6 : level === "soon" ? -1e6 : 0) + Math.max(-1e5, Math.min(1e5, near));
}

export function addMonths(day: number, months: number): number {
  const d = new Date(day * DAY);
  const target = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0)).getUTCDate();
  return target / DAY + Math.min(d.getUTCDate(), last) - 1;
}

export function serviceState(item: ServiceItem, values: Readonly<Record<string, number>>, today = todayDay(), u?: Units): ServiceState {
  const kmLeft = item.km === undefined ? undefined : values[kmKey(item.id)]! + item.km - SIM_KM;
  const dueDay = item.months === undefined ? undefined : addMonths(values[dayKey(item.id)]!, item.months);
  const daysLeft = dueDay === undefined ? undefined : dueDay - today;
  const level = serviceLevel(kmLeft, daysLeft);
  const parts: string[] = [];
  if (kmLeft !== undefined) parts.push(kmLeft < 0 ? `${formatDistance(-kmLeft, u)} over` : `${formatDistance(kmLeft, u)} left`);
  if (dueDay !== undefined) parts.push(`${daysLeft! < 0 ? "was due" : "by"} ${new Date(dueDay * DAY).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })}`);
  const word = level === "overdue" ? "Overdue: " : level === "soon" ? "Due soon: " : "";
  return { ...(kmLeft === undefined ? {} : { kmLeft }), ...(dueDay === undefined ? {} : { due: dayIso(dueDay), daysLeft: daysLeft! }), level, text: word + parts.join(" · ") };
}
