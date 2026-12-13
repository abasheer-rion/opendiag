// Asks this site which build is deployed. Nothing is sent but the request itself.
import { toast } from "@opendiag/ui";
import { BUILD, type Build } from "../../components/build.ts";

export type UpdateState = "idle" | "checking" | "latest" | "update" | "failed";

/** True when the deployed file names a different version or build. Undefined when it is not a version file. */
export function isNewer(deployed: unknown, mine: Build): boolean | undefined {
  const d = deployed as Partial<Build> | null;
  if (!d || typeof d.version !== "string" || typeof d.build !== "string") return undefined;
  return d.version !== mine.version || d.build !== mine.build;
}

export async function askForUpdate(get: typeof fetch, mine: Build): Promise<"latest" | "update" | "failed"> {
  try {
    const res = await get("/version.json", { cache: "no-store" });
    if (!res.ok) return "failed";
    const newer = isNewer(await res.json(), mine);
    return newer === undefined ? "failed" : newer ? "update" : "latest";
  } catch {
    return "failed";
  }
}

let state: UpdateState = "idle";
let told = false;
let busy = false;
let last = 0;
const subs = new Set<() => void>();
const set = (s: UpdateState) => {
  state = s;
  subs.forEach((f) => f());
};
export const updateState = () => state;
export const onUpdateState = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

export async function check(): Promise<void> {
  if (state === "checking" || busy) return;
  busy = true;
  const found = state === "update";
  last = Date.now();
  // An update already found keeps its button while it is checked again.
  if (!found) set("checking");
  const next = await askForUpdate(window.fetch.bind(window), BUILD);
  busy = false;
  // A failed check does not take back an update already seen.
  set(next === "failed" && found ? "update" : next);
  if (next === "update" && !told) {
    told = true;
    toast("Update available", { ms: 30_000, action: { label: "Reload", run: () => window.location.reload() } });
  }
}

const AGAIN_MS = 10 * 60_000;

/** Checks at start and when the tab is looked at again. The dev server has nothing to compare with. */
export function watchForUpdates(): void {
  void check();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && navigator.onLine && Date.now() - last > AGAIN_MS) void check();
  });
}
