// The assisted job's calls, kept apart from the main bridge so the two files change independently.
// In the desktop app the page gets them on window.opendiagPro. In a browser (development) the same
// calls go to the local helper on this computer, by the same fixed channel names.
import type { AssistView } from "../../../core/src/pro/index.ts";

export type { AssistView };
export interface AssistStopReply { ok: true; stopping: boolean; message: string }

export interface AssistApi {
  /** One button. The value comes from the feature's own list; the name is saved with the job. */
  start(a: { value: number; name: string; ack?: boolean; canaryOnly?: boolean; confirm: true }): Promise<AssistView>;
  view(): Promise<AssistView>;
  /** Writing off now. Always answers. */
  stop(): Promise<AssistStopReply>;
  /** The owner's answer to a yellow result, or the one-click put-back. */
  answer(a: { choice: "keep" | "put-back"; confirm: true }): Promise<AssistView>;
}

type Raw = Partial<Record<"assistStart" | "assistView" | "assistStop" | "assistAnswer", (a?: unknown) => Promise<unknown>>>;

const CHANNEL = { start: "pro:assist-start", view: "pro:assist-view", stop: "pro:assist-stop", answer: "pro:assist-answer" } as const;
const NAME = { start: "assistStart", view: "assistView", stop: "assistStop", answer: "assistAnswer" } as const;

async function viaHelper(channel: string, args: unknown): Promise<unknown> {
  const r = await fetch("/pro-ipc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel, args }) });
  const j = (await r.json()) as { ok: true; data: unknown } | { ok: false; error: string };
  if (!j.ok) throw new Error(j.error);
  return j.data;
}

export function getAssistBridge(): AssistApi {
  const raw = (window as unknown as { opendiagPro?: Raw }).opendiagPro;
  const call = (k: keyof typeof CHANNEL) => (args?: unknown): Promise<unknown> => {
    const f = raw?.[NAME[k]];
    return f ? f(args) : viaHelper(CHANNEL[k], args);
  };
  return {
    start: (a) => call("start")(a) as Promise<AssistView>,
    view: () => call("view")() as Promise<AssistView>,
    stop: () => call("stop")() as Promise<AssistStopReply>,
    answer: (a) => call("answer")(a) as Promise<AssistView>,
  };
}
