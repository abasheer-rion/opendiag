// The one connection to the car. Connect once; it stays open across pages until it is released.
import { ConnectError, open, type Opener } from "../connect/session.ts";
import { Adapter, LinkGone } from "./elm.ts";

export type LinkEnd = "user" | "unplugged" | "signed-out" | "page-hidden";

export interface LinkState {
  status: "disconnected" | "connecting" | "connected";
  /** What is using the car right now, e.g. "scan" or "live". */
  busy?: string;
  /** Why the last connection ended. */
  ended?: LinkEnd;
  adapter?: string;
  /** ELM327 protocol number; "6" is the 500 kbit/s CAN that module reading needs. */
  protocol?: string;
  /** A pretend car. Every page showing data from it must say so. */
  simulated: boolean;
}

export class NotConnected extends Error {
  constructor() {
    super("no car is connected");
    this.name = "NotConnected";
  }
}

const OFF: LinkState = { status: "disconnected", simulated: false };

export function createCarLink() {
  let state = OFF;
  let adapter: Adapter | undefined;
  let connecting: AbortController | undefined;
  /** Moves on every connect and release, so work queued for an old connection never runs on a new one. */
  let turn = 0;
  let queue: Promise<unknown> = Promise.resolve();
  const listeners = new Set<() => void>();

  const set = (next: LinkState) => {
    state = next;
    for (const l of [...listeners]) l();
  };

  async function disconnect(why: LinkEnd = "user"): Promise<void> {
    if (state.status === "disconnected") return;
    turn++;
    connecting?.abort();
    connecting = undefined;
    const a = adapter;
    adapter = undefined;
    set({ ...OFF, ended: why });
    await a?.close();
  }

  /** `openers` are tried in turn (a cable can run at more than one speed). Failures are ConnectError. */
  async function connect(openers: readonly Opener[], { signal, openMs = 15_000 }: { signal?: AbortSignal; openMs?: number } = {}): Promise<void> {
    if (state.status !== "disconnected") throw new ConnectError("open", "already connected");
    const mine = ++turn;
    const control = new AbortController();
    connecting = control;
    const stop = () => control.abort();
    signal?.addEventListener("abort", stop);
    if (signal?.aborted) control.abort();
    set({ status: "connecting", simulated: false });
    /** The port closed by itself. */
    let pulled = false;
    const why = (e: unknown) => {
      if (control.signal.aborted) return new ConnectError("cancelled");
      if (pulled && !(e instanceof ConnectError && e.kind === "no-adapter")) return new ConnectError("unplugged");
      return e instanceof ConnectError ? e : new ConnectError("no-adapter");
    };
    try {
      let failure = new ConnectError("open");
      for (const [i, opener] of openers.entries()) {
        const port = await open(opener, openMs, control.signal);
        pulled = false;
        const a = new Adapter(port, () => {
          pulled = true;
          if (adapter === a) void disconnect("unplugged");
        });
        const cancel = () => void a.close();
        control.signal.addEventListener("abort", cancel);
        try {
          let spoke = false;
          try {
            spoke = await a.init();
          } catch (e) {
            failure = why(e);
          }
          if (control.signal.aborted) throw new ConnectError("cancelled");
          // The wrong serial speed stays silent, so the next one still gets a turn.
          if (!spoke) {
            failure = new ConnectError("no-adapter");
            await a.close();
            if (i < openers.length - 1) continue;
            throw failure;
          }
          try {
            if ((await a.request({ obd: 0x7df }, Uint8Array.of(0x01, 0x00), 12_000))[0] !== 0x41) throw new ConnectError("car-off");
          } catch (e) {
            throw control.signal.aborted || a.lost ? why(e) : new ConnectError("car-off");
          }
          const protocol = await a.protocol().catch(() => undefined);
          if (control.signal.aborted || a.lost || mine !== turn) throw why(new ConnectError("unplugged"));
          adapter = a;
          set({ status: "connected", adapter: a.banner, simulated: port.simulated === true, ...(protocol ? { protocol } : {}) });
          return;
        } catch (e) {
          await a.close();
          throw e;
        } finally {
          control.signal.removeEventListener("abort", cancel);
        }
      }
      throw failure;
    } catch (e) {
      if (mine === turn) set(OFF);
      throw why(e);
    } finally {
      signal?.removeEventListener("abort", stop);
      if (connecting === control) connecting = undefined;
    }
  }

  /** One job at a time has the car. Jobs wait their turn; a job from a released connection is refused. */
  function run<T>(name: string, job: (a: Adapter) => Promise<T>): Promise<T> {
    const mine = turn;
    const go = async () => {
      const a = adapter;
      if (!a || mine !== turn) throw new NotConnected();
      set({ ...state, busy: name });
      try {
        return await job(a);
      } catch (e) {
        throw e instanceof LinkGone ? new NotConnected() : e;
      } finally {
        if (mine === turn) {
          const { busy: _, ...rest } = state;
          set(rest);
        }
      }
    };
    const p = queue.then(go, go);
    queue = p.catch(() => undefined);
    return p;
  }

  return {
    getState: (): LinkState => state,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    connect,
    disconnect,
    run,
  };
}

export type CarLink = ReturnType<typeof createCarLink>;

/** Release the adapter when the tab is closed or left. */
export function releaseOnPageHide(link: CarLink, page: Pick<EventTarget, "addEventListener" | "removeEventListener">): () => void {
  const go = () => void link.disconnect("page-hidden");
  page.addEventListener("pagehide", go);
  return () => page.removeEventListener("pagehide", go);
}

interface Auth {
  onAuthStateChange(cb: (event: string) => void): { data: { subscription: { unsubscribe(): void } } };
}

/** Release the adapter on sign-out. Pass `supabase.auth`. */
export function releaseOnSignOut(link: CarLink, auth: Auth): () => void {
  const { data } = auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") void link.disconnect("signed-out");
  });
  return () => data.subscription.unsubscribe();
}
