// What the home page's mini window shows. Fixed content: nothing here is random, and no number comes from a car.
// Every figure is a made-up demo value, and the page says so.

export type ShowcaseId = "logging" | "coding" | "overview";

export interface ShowcaseTab {
  id: ShowcaseId;
  title: string;
  /** Two or three plain sentences about that screen. */
  say: string;
  /** Short technical lines: what it can do and where its limits are. */
  points: readonly string[];
  /** What the picture shows, for people who cannot see it. */
  alt: string;
}

export const SHOWCASE: readonly ShowcaseTab[] = [
  {
    id: "logging",
    title: "Logging",
    say: "Pick the values you care about and record them as the car runs. Set a limit, such as battery voltage staying above 12 volts, and the log tells you if it held.",
    points: [
      "Reads live values over an ENET cable on a BMW F30.",
      "A threshold test ends in a pass or fail line, with the lowest value it saw.",
      "Profiles are saved with the log, so a test can be repeated later.",
      "Timing limits are guesses until it has run on a real car.",
    ],
    alt: "The logging screen: a list of saved log profiles on the left and, on the right, the results of the last run as a list of tests, each marked passed, close or no data. Demo values.",
  },
  {
    id: "coding",
    title: "Pro coding",
    say: "A coding job runs nine fixed stages, with a saved and double-checked backup before anything is written. Writing is switched on for one module for the length of the job, and the app tries to put the saved copy back by itself if a step goes wrong.",
    points: [
      "The body module only, starting with daytime lights.",
      "The backup is saved, encrypted and read back before the first write.",
      "A canary write comes before the real one, and a Stop button stays on screen.",
      "Every other module stays read only. There is no flashing and no key work.",
    ],
    alt: "The assisted coding job: nine stages with five done and one working, beside the guard states for writing, the backup and the put-back. Practice mode.",
  },
  {
    id: "overview",
    title: "Overview",
    say: "One scan asks every module who it is and what it has stored. You get a tile per module, one list of faults, and a history of earlier scans with the mileage the car reported.",
    points: [
      "A scan only reads. It sends no writes.",
      "Airbag and emissions codes are shown, never hidden.",
      "History is kept on your computer, and the backup file is encrypted.",
      "Runs without a car in practice mode, so you can try every screen first.",
    ],
    alt: "The overview screen: eight module tiles, a short fault list and a timeline of earlier scans. Demo values.",
  },
] as const;

/** How long a screen stays before the next one fades in. */
export const ADVANCE_MS = 6000;
/** After someone picks a screen by hand, the automatic loop starts again after this long. It never stops for good. */
export const RESUME_MS = 9000;

/** The tab to move to for a key press, or undefined when the key is not one the tab list handles. */
export function tabForKey(key: string, current: number, count: number): number | undefined {
  if (key === "ArrowRight" || key === "ArrowDown") return (current + 1) % count;
  if (key === "ArrowLeft" || key === "ArrowUp") return (current + count - 1) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return undefined;
}

/** Whether the showcase should move to the next screen by itself: not while the pointer or keyboard is inside, not after Pause, never under reduced motion. */
export const shouldAdvance = (s: { held: boolean; paused: boolean; reduced: boolean }): boolean => !s.held && !s.paused && !s.reduced;

/** How long to wait before the next screen: longer right after a hand pick, so the pick is not undone at once. */
export const advanceDelay = (justPicked: boolean): number => (justPicked ? RESUME_MS : ADVANCE_MS);

/** The screen after this one. */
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

export const PROFILES: readonly { name: string; what: string; icon: string }[] = [
  { name: "Idle check", what: "Speed, coolant, battery, fuel trim", icon: "gauge" },
  { name: "Warm-up", what: "Coolant and intake air, ten minutes", icon: "clock" },
  { name: "Charging test", what: "Battery and charging voltage", icon: "backup" },
  { name: "Cold start", what: "First ten seconds after a start", icon: "record" },
];

export const RESULTS: readonly { test: string; tone: Tone; word: string; note: string }[] = [
  { test: "Coolant stays below 105 °C", tone: "ok", word: "Passed", note: "Highest 91 °C" },
  { test: "Idle speed between 650 and 900 rpm", tone: "ok", word: "Passed", note: "Range 742 to 861" },
  { test: "Fuel trim within 10 %", tone: "warn", word: "Close", note: "Peak 7.4 %" },
  { test: "Intake air below 60 °C", tone: "neutral", word: "No data", note: "Not in profile" },
];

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
  { code: "93C2", text: "Seat sensor, circuit open", tone: "alert", word: "Fault" },
  { code: "A1F0", text: "Door module, low voltage once", tone: "warn", word: "Note" },
];

export const HISTORY: readonly { when: string; what: string; km: string }[] = [
  { when: "14 Nov", what: "Scan", km: "78 412 km" },
  { when: "02 Nov", what: "Cleared", km: "78 120 km" },
  { when: "19 Sep", what: "Scan", km: "76 905 km" },
];
