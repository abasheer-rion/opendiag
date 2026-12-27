// What the home page's mini window shows, and how each screen fills in over time. Nothing here is random, and no number comes from a car.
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
    say: "Pick what to watch and record it while the car runs. Set a limit, such as the battery staying above 12 volts, and the log tells you if it held.",
    points: ["Live values over an ENET cable on a BMW F30.", "A plain pass or fail, with the lowest value it saw."],
    alt: "The logging screen filling in: a log profile is picked, a limit is typed, values are recorded and the test results appear one by one. Demo values.",
  },
  {
    id: "coding",
    title: "Pro coding",
    say: "Choose a setting and the app saves a copy of the module before it changes anything, then works in fixed steps. If a step goes wrong, it tries to put the saved copy back by itself.",
    points: ["Starts with daytime lights, on the body module only.", "A Stop button stays on screen.", "No flashing and no key work."],
    alt: "A coding job in practice mode: the setting is chosen, then nine steps complete one by one while the guards show the backup saved and writing switched off at the end.",
  },
  {
    id: "overview",
    title: "Overview",
    say: "One scan asks every module what it has stored. You get one list of faults and a history of earlier scans with the mileage the car reported.",
    points: ["A scan only reads. It changes nothing.", "Airbag and emissions codes are always shown.", "Try every screen in practice mode, with no car."],
    alt: "A whole-car scan in progress: the car is entered, modules answer one by one, then faults and the scan history appear. Demo values.",
  },
] as const;

/** How long each screen's sequence takes, and how long the finished screen stays before the next one. */
export const SEQUENCE_MS: Record<ShowcaseId, number> = { logging: 7000, coding: 8600, overview: 7000 };
export const HOLD_MS = 2000;
/** The sequence is stepped this often. */
export const STEP_MS = 100;

export interface ShowcaseState {
  active: number;
  /** Time into the active screen's sequence. */
  ms: number;
}

/**
 * The state `dt` later. When a screen is done and has been held, the next one starts from nothing.
 * While `held` (keyboard focus is inside) the same screen starts over, so the tab under the keyboard does not move.
 */
export function stepShowcase(s: ShowcaseState, dt: number, held = false): ShowcaseState {
  const id = SHOWCASE[s.active]!.id;
  const ms = s.ms + dt;
  if (ms < SEQUENCE_MS[id] + HOLD_MS) return { active: s.active, ms };
  return { active: held ? s.active : nextFrame(s.active, SHOWCASE.length), ms: 0 };
}

/** The part of `text` typed by `ms`, typing from `from` at 45ms a letter. */
export const typed = (text: string, ms: number, from: number): string => text.slice(0, Math.max(0, Math.floor((ms - from) / 45)));

export function loggingAt(ms: number) {
  const recorded = Math.min(TRACE.length, Math.max(0, Math.floor((ms - 2000) / 120) + 1));
  const i = Math.max(0, recorded - 1);
  return {
    picked: ms >= 500,
    limit: typed(LIMIT_TEXT, ms, 800),
    recording: ms >= 2000 && recorded < TRACE.length,
    recorded,
    volts: recorded ? TRACE[i]!.toFixed(1) : "",
    rpm: recorded ? String(742 + ((i * 37) % 120)) : "",
    coolant: recorded ? String(86 + Math.floor(i / 4)) : "",
    /** How many result lines have landed: the battery line first, then RESULTS. */
    results: Math.max(0, Math.min(RESULTS.length + 1, Math.floor((ms - 4600) / 450) + 1)),
    saved: typed("idle-check.json", ms, 6200),
  };
}

export function codingAt(ms: number) {
  const done = Math.max(0, Math.min(STAGES.length, Math.floor((ms - 2200) / 700)));
  const working = ms >= 2200 && done < STAGES.length ? done : -1;
  const rows = STAGES.map((title, i): StageRow => ({
    n: i + 1,
    title,
    ...(i < done ? { tone: "ok", word: "Done", icon: "checkCircle" } : i === working ? { tone: "neutral", word: "Working", icon: "refresh" } : { tone: "neutral", word: "Waiting", icon: "clock" }),
  }));
  const backup = done >= 3;
  const writing = done >= 5 && done < STAGES.length;
  const guards: { label: string; value: string; tone: Tone; icon: string }[] = [
    { label: "Writing", value: writing ? "On for this module only" : "Off", tone: writing ? "warn" : "ok", icon: "lock" },
    { label: "Backup", value: backup ? "Saved and checked" : "Not yet made", tone: backup ? "ok" : "neutral", icon: "backup" },
    { label: "Put-back", value: backup ? "Ready" : "Needs the backup", tone: backup ? "ok" : "neutral", icon: "refresh" },
    { label: "Other modules", value: "Read only", tone: "ok", icon: "eye" },
  ];
  return { module: typed("Body module", ms, 200), change: typed("Daytime lights", ms, 900), value: ms >= 1800 ? "Off to On" : "", rows, guards, done: done === STAGES.length };
}

export function overviewAt(ms: number) {
  const answered = Math.max(0, Math.min(MODULES.length, Math.floor((ms - 1300) / 400) + 1));
  return {
    car: typed("2017 BMW F30", ms, 200),
    answered,
    asking: ms >= 900 && answered < MODULES.length ? answered : -1,
    faults: Math.max(0, Math.min(FAULTS.length, Math.floor((ms - 4700) / 500) + 1)),
    history: Math.max(0, Math.min(HISTORY.length, Math.floor((ms - 5700) / 400) + 1)),
  };
}

/** How long a screen stays, for people who read it: the sequence plus the hold. */
export const screenMs = (id: ShowcaseId): number => SEQUENCE_MS[id] + HOLD_MS;

/** The tab to move to for a key press, or undefined when the key is not one the tab list handles. */
export function tabForKey(key: string, current: number, count: number): number | undefined {
  if (key === "ArrowRight" || key === "ArrowDown") return (current + 1) % count;
  if (key === "ArrowLeft" || key === "ArrowUp") return (current + count - 1) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return undefined;
}

/** The screen after this one. */
export const nextFrame = (current: number, count: number): number => (current + 1) % count;

/** Battery voltage over about a minute: a steady line with one dip that stays above the limit. Fixed numbers. */
export const TRACE: readonly number[] = [12.7, 12.7, 12.6, 12.6, 12.5, 12.4, 12.3, 12.3, 12.4, 12.5, 12.6, 12.6, 12.7, 12.7, 12.6, 12.6, 12.5, 12.5, 12.6, 12.6, 12.7];
export const TRACE_LIMIT = 12.0;
export const LIMIT_TEXT = "Battery above 12.0 V";
/** Whether the recording stays at or above the limit. The result line is worked out from this, not typed in. */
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
];

export type Tone = "ok" | "warn" | "alert" | "neutral";

/** The nine stages as the Pro window lists them. */
export const STAGES: readonly string[] = [
  "Connect and identify",
  "Pre-flight checks",
  "Save and double-check the backup",
  "Dry run on a copy",
  "Arm writing, for this job only",
  "Canary write",
  "Real write",
  "Post-flight checks",
  "Switch writing off and report",
];
export interface StageRow { n: number; title: string; tone: Tone; word: string; icon: string }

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
