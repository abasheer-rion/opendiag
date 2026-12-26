// What the home page's mini window shows. Fixed content: nothing here is random, and no number comes from a car.
// Every figure is a made-up demo value, and the page says so.

export type ShowcaseId = "logging" | "coding" | "overview";

export interface ShowcaseTab {
  id: ShowcaseId;
  title: string;
  /** Two or three plain sentences about that screen. */
  say: string;
  /** What the picture shows, for people who cannot see it. */
  alt: string;
}

export const SHOWCASE: readonly ShowcaseTab[] = [
  {
    id: "logging",
    title: "Logging",
    say: "Pick the values you care about and record them as the car runs. Set a limit, such as battery voltage staying above 12 volts, and the log tells you if it held.",
    alt: "The logging screen: live values on the left, a trace of battery voltage with a limit line, and a result line saying the test passed. Demo values.",
  },
  {
    id: "coding",
    title: "Pro coding",
    say: "A coding job runs nine fixed stages, with a saved and double-checked backup before anything is written. Writing is switched on for one module for the length of the job, and a saved copy is put back by itself if something is unexpected.",
    alt: "The assisted coding job: nine stages with five done and one working, beside the guard states for writing, the backup and the put-back. Practice mode.",
  },
  {
    id: "overview",
    title: "Overview",
    say: "One scan asks every module who it is and what it has stored. You get a tile per module, one list of faults, and a history of earlier scans with the mileage the car reported.",
    alt: "The overview screen: eight module tiles, a short fault list and a timeline of earlier scans. Demo values.",
  },
] as const;

/** How long a frame stays before the next one fades in. */
export const ADVANCE_MS = 5000;

/** The tab to move to for a key press, or undefined when the key is not one the tab list handles. */
export function tabForKey(key: string, current: number, count: number): number | undefined {
  if (key === "ArrowRight" || key === "ArrowDown") return (current + 1) % count;
  if (key === "ArrowLeft" || key === "ArrowUp") return (current + count - 1) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return undefined;
}

/** Whether the showcase should move to the next frame by itself. */
export const shouldAdvance = (s: { paused: boolean; picked: boolean; reduced: boolean }): boolean => !s.paused && !s.picked && !s.reduced;

/** The frame after this one. */
export const nextFrame = (current: number, count: number): number => (current + 1) % count;

/** Battery voltage over about a minute: a steady line with one dip that stays above the limit. Fixed numbers. */
export const TRACE: readonly number[] = [12.7, 12.7, 12.6, 12.6, 12.5, 12.4, 12.3, 12.3, 12.4, 12.5, 12.6, 12.6, 12.7, 12.7, 12.6, 12.6, 12.5, 12.5, 12.6, 12.6, 12.7];
export const TRACE_LIMIT = 12.0;
export const TRACE_MIN = 11.8;
export const TRACE_MAX = 12.9;
export const TRACE_W = 200;
export const TRACE_H = 80;

const y = (v: number): number => Math.round(((TRACE_MAX - v) / (TRACE_MAX - TRACE_MIN)) * TRACE_H * 10) / 10;

/** The trace as an SVG path, inside TRACE_W by TRACE_H. */
export function tracePath(values: readonly number[] = TRACE): string {
  const step = TRACE_W / (values.length - 1);
  return values.map((v, i) => `${i === 0 ? "M" : "L"}${Math.round(i * step * 10) / 10} ${y(v)}`).join(" ");
}
export const limitY = (): number => y(TRACE_LIMIT);
/** Whether the trace stays at or above the limit. The frame's result line is drawn from this, not typed in. */
export const tracePassed = (values: readonly number[] = TRACE): boolean => values.every((v) => v >= TRACE_LIMIT);

export const LIVE_VALUES = [
  { label: "Engine speed", value: "1 850", unit: "rpm" },
  { label: "Coolant", value: "88", unit: "°C" },
  { label: "Battery", value: "12.6", unit: "V" },
  { label: "Intake air", value: "24", unit: "°C" },
] as const;

export type Tone = "ok" | "warn" | "alert" | "neutral";

/** The nine stages as the Pro window lists them, with one frozen moment: five done, the sixth working. */
export const STAGE_ROWS: readonly { n: number; title: string; tone: Tone; word: string; icon: string }[] = [
  { n: 1, title: "Connect and identify", tone: "ok", word: "Done", icon: "checkCircle" },
  { n: 2, title: "Pre-flight checks", tone: "ok", word: "Done", icon: "checkCircle" },
  { n: 3, title: "Save and double-check the backup", tone: "ok", word: "Done", icon: "checkCircle" },
  { n: 4, title: "Dry run on a copy", tone: "ok", word: "Done", icon: "checkCircle" },
  { n: 5, title: "Arm writing, for this job only", tone: "ok", word: "Done", icon: "checkCircle" },
  { n: 6, title: "Canary write", tone: "neutral", word: "Working", icon: "refresh" },
  { n: 7, title: "Real write", tone: "neutral", word: "Waiting", icon: "clock" },
  { n: 8, title: "Post-flight checks", tone: "neutral", word: "Waiting", icon: "clock" },
  { n: 9, title: "Switch writing off and report", tone: "neutral", word: "Waiting", icon: "clock" },
];

export const GUARDS: readonly { label: string; value: string; tone: Tone; icon: string }[] = [
  { label: "Writing", value: "On for this module only", tone: "warn", icon: "lock" },
  { label: "Backup", value: "Saved and checked", tone: "ok", icon: "backup" },
  { label: "Put-back", value: "Ready, runs by itself", tone: "ok", icon: "refresh" },
  { label: "Other modules", value: "Read only", tone: "ok", icon: "eye" },
];

export const MODULES: readonly { name: string; what: string; tone: Tone; word: string }[] = [
  { name: "DME", what: "Engine", tone: "ok", word: "No faults" },
  { name: "EGS", what: "Gearbox", tone: "ok", word: "No faults" },
  { name: "DSC", what: "Brakes", tone: "ok", word: "No faults" },
  { name: "EPS", what: "Steering", tone: "ok", word: "No faults" },
  { name: "FEM", what: "Body", tone: "warn", word: "1 note" },
  { name: "KOMBI", what: "Cluster", tone: "ok", word: "No faults" },
  { name: "IHKA", what: "Climate", tone: "ok", word: "No faults" },
  { name: "ACSM", what: "Airbag", tone: "alert", word: "1 fault" },
];

export const FAULTS: readonly { code: string; text: string; tone: Tone; word: string }[] = [
  { code: "93C2", text: "Passenger seat sensor, circuit open", tone: "alert", word: "Fault" },
  { code: "A1F0", text: "Door module, supply voltage low once", tone: "warn", word: "Note" },
];

export const HISTORY: readonly { when: string; what: string; km: string }[] = [
  { when: "14 Nov", what: "Scan, 2 codes", km: "78 412 km" },
  { when: "02 Nov", what: "Code cleared", km: "78 120 km" },
  { when: "19 Sep", what: "Scan, 3 codes", km: "76 905 km" },
];
