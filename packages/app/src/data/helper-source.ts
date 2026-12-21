// Browser ENET through the local helper (`opendiag helper` on the same PC).
// Browsers cannot open ENET's TCP/UDP sockets, so the page talks HTTP to
// 127.0.0.1 only, with the pairing code the helper printed. The helper exposes
// the same fixed read-only channel list as the desktop app: no raw UDS, no clear,
// no write. The pairing code lives in memory for this tab only, never in a URL.
import type { OpenDiagApi } from "./bridge.ts";

export const HELPER_URL = "http://127.0.0.1:17321";

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export interface HelperOptions {
  token: string;
  /** Loopback only; anything else is refused before a request is made. */
  baseUrl?: string;
  fetch?: Fetch;
}

export function helperBaseUrl(raw = HELPER_URL): string {
  const u = new URL(raw);
  const loopback = u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "[::1]";
  if (u.protocol !== "http:" || !loopback || u.username || u.password || (u.pathname !== "/" && u.pathname !== "")) {
    throw new Error("The helper address must be on this computer, like http://127.0.0.1:17321.");
  }
  return u.origin;
}

export function createHelperApi(opts: HelperOptions): OpenDiagApi {
  const base = helperBaseUrl(opts.baseUrl);
  const token = opts.token.replace(/[\s-]/g, "");
  if (token.length < 16) throw new Error("Paste the pairing code the helper printed.");
  const doFetch: Fetch = opts.fetch ?? ((url, init) => fetch(url, init));
  let nextId = 1;

  async function call<T>(channel: string, args?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(`${base}/rpc`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ id: nextId++, channel, ...(args === undefined ? {} : { args }) }),
      });
    } catch {
      throw new Error(
        "Could not reach the helper on this computer. Start it with: opendiag helper, keep that window open, then try again. " +
        "If the browser asks about local network access, allow it for this site.",
      );
    }
    const body = (await res.json().catch(() => undefined)) as { ok?: boolean; data?: T; error?: string } | undefined;
    if (!res.ok || !body?.ok) {
      if (res.status === 401) throw new Error("That pairing code was not accepted. Copy the code the helper printed and try again.");
      throw new Error(body?.error ?? `The helper answered ${res.status}.`);
    }
    return body.data as T;
  }

  return {
    listAdapters: () => call("adapters:list"),
    connect: (a) => call("session:connect", a),
    disconnect: () => call("session:disconnect"),
    scan: (a) => call("scan:run", a ?? {}),
    readFaults: (a) => call("faults:read", a ?? {}),
    vehicleInfo: () => call("vehicle:info"),
    vehicleOrder: (a) => call("vehicle:order", a),
    readLive: (a) => call("live:read", a),
    listSensors: () => call("live:sensors"),
    findAdapters: () => call("adapters:find"),
    runDoctor: (a) => call("doctor:run", a ?? {}),
    linkStatus: () => call("link:status"),
  };
}

/** Is a helper running? Health needs no pairing code and touches no car. */
export async function helperRunning(baseUrl = HELPER_URL, doFetch: Fetch = (u, i) => fetch(u, i)): Promise<boolean> {
  try {
    const res = await doFetch(`${helperBaseUrl(baseUrl)}/health`, { method: "GET" });
    const body = (await res.json().catch(() => undefined)) as { service?: string } | undefined;
    return res.ok && body?.service === "opendiag-helper";
  } catch {
    return false;
  }
}
