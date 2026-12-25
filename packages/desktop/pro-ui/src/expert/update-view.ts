import type { UpdateReply } from "../bridge.ts";

export interface UpdateLook {
  tone: "accent" | "neutral" | "warn" | "alert";
  title: string;
  detail: string;
  /** Only a fresh "available" answer offers the download page. */
  canOpen: boolean;
}

/** What the window shows for each answer of the manual check. Plain words, no addresses. */
export function updateLook(r: UpdateReply | undefined): UpdateLook | undefined {
  if (!r) return undefined;
  switch (r.state) {
    case "up-to-date":
      return { tone: "neutral", title: "Up to date", detail: `This is version ${r.current}, the newest one.`, canOpen: false };
    case "available":
      return { tone: "accent", title: `Version ${r.version} available`, detail: r.notes, canOpen: true };
    case "blocked":
      return { tone: "warn", title: "Not checked", detail: r.message, canOpen: false };
    case "failed":
      return { tone: "alert", title: "Could not check", detail: r.message, canOpen: false };
  }
}

export const UPDATE_PRIVACY = "Only when you press the button, this app asks the OpenDiag website for one small signed file. It sends no car data, no VIN and nothing about you. It never downloads or installs anything by itself.";
