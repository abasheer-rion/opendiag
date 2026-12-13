// US recall campaigns from NHTSA's public service. It is asked by model and year only, never by VIN.
export const NHTSA_ORIGIN = "https://api.nhtsa.gov";

export interface Recall {
  id: string;
  /** ISO date, or empty. */
  date: string;
  part: string;
  summary: string;
  /** NHTSA's "do not drive" or "park outside" flags. */
  urgent: boolean;
}

/** NHTSA files some cars under the badge (320I) and some under the series (3 SERIES), so both are asked. */
export function recallModels(model: string, series: readonly string[]): string[] {
  const names = [model, ...series].map((n) => n.trim().toUpperCase()).filter(Boolean);
  return [...new Set(names)];
}

export const recallUrl = (model: string, year: number): string => `${NHTSA_ORIGIN}/recalls/recallsByVehicle?make=BMW&model=${encodeURIComponent(model)}&modelYear=${year}`;

/** Undefined when the reply is not a recall list. */
export function parseRecalls(body: unknown): Recall[] | undefined {
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return undefined;
  return results.flatMap((r: Record<string, unknown>) => {
    if (typeof r?.NHTSACampaignNumber !== "string") return [];
    const d = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(r.ReportReceivedDate));
    return [{ id: r.NHTSACampaignNumber, date: d ? `${d[3]}-${d[2]}-${d[1]}` : "", part: String(r.Component ?? "").split(":")[0]!.toLowerCase(), summary: String(r.Summary ?? ""), urgent: r.parkIt === true || r.parkOutSide === true }];
  });
}

/** One list, newest first, each campaign once. */
export const mergeRecalls = (lists: readonly (readonly Recall[])[]): Recall[] =>
  [...new Map(lists.flat().map((r) => [r.id, r])).values()].sort((a, b) => b.date.localeCompare(a.date));

export async function fetchRecalls(models: readonly string[], year: number, get: typeof fetch = fetch): Promise<Recall[]> {
  const lists = await Promise.all(models.map(async (m) => {
    // The service answers "none found" with status 400 and an empty list, so the body decides.
    const r = await get(recallUrl(m, year), { credentials: "omit", referrerPolicy: "no-referrer" });
    const list = parseRecalls(await r.json());
    if (!list) throw new Error("unexpected reply");
    return list;
  }));
  return mergeRecalls(lists);
}
