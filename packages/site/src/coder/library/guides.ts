// Short how-to guides, in our own words. They describe what this app does today; nothing here has been tried on a real car.
// Anything only the real app has is marked, and the demo leaves it out.

/** A step. `{ real }` steps are only shown in the real app, never in the demo. */
export type Step = string | { real: string };

export interface Guide {
  id: string;
  title: string;
  icon: string;
  /** One line that says what the guide is for. */
  about: string;
  /** An everyday comparison. */
  like: string;
  steps: readonly Step[];
  /** Extra headed lists after the steps, for reference material such as a report layout. */
  parts?: readonly { heading: string; lines: readonly string[] }[];
  /** Something to know before starting. */
  note?: string;
  /** More to know that only holds in the real app. */
  realNote?: string;
  link?: readonly [label: string, href: string];
  /** The whole guide is about something the demo does not have. */
  real?: true;
  /** Word ids to link at the bottom. */
  related: readonly string[];
}

/** Pages the demo does not have. Links to them are left out there. */
export const REAL_ONLY_LINKS: readonly string[] = ["#connect", "#demo"];

export const stepText = (s: Step): string => (typeof s === "string" ? s : s.real);

/** The guide as a reader of the demo or of the real app sees it. */
export function guideFor(g: Guide, demo: boolean): Guide {
  if (!demo) return g;
  const { realNote: _dropped, link, ...rest } = g;
  return { ...rest, steps: g.steps.filter((s) => typeof s === "string"), ...(link && !REAL_ONLY_LINKS.includes(link[1]) ? { link } : {}) };
}

/** The three guides shown big at the top of the Library, with their own short titles. */
export const FEATURED: readonly { id: string; title: string; about: string }[] = [
  { id: "start-here", title: "Start here", about: "Where to begin if you have never used a diagnostic tool: what to read first and what to try." },
  { id: "coding-pages", title: "Coding and what it changes", about: "What the labels on the coding pages mean, and what a setting can and cannot do." },
  { id: "clear-faults", title: "Clearing faults, soft and hard", about: "What erasing codes does, what it does not, and why a code can come back." },
];

export const GUIDES: readonly Guide[] = [
  {
    id: "start-here",
    title: "Start here",
    icon: "book",
    about: "Where to begin if you have never used a diagnostic tool.",
    like: "Like reading the front page of a manual before you open the toolbox.",
    steps: [
      "Read a few words first: fault code, control unit and coding. They come up everywhere else.",
      "Find your car's family under Cars, to see what OpenDiag does for it. Most families are read only.",
      "Look at the coding pages on the simulated car to see what a change looks like before you touch a real one.",
      { real: "When you are ready, connect an adapter and read your own car." },
      "Look any code you find up under Common issues.",
    ],
    note: "Everything in the Library is in our own words, and none of it has been tried on a real car yet.",
    link: ["Try the demo", "#demo"],
    related: ["dtc", "module", "coding", "simulated"],
  },
  {
    id: "connect",
    title: "Connect an adapter",
    icon: "obd",
    about: "Link this browser to your car so it can read.",
    like: "Like pairing a Bluetooth speaker: plug it in, pick it from a list and wait for it to answer.",
    steps: [
      "Use Chrome or Edge on a computer. Other browsers cannot talk to adapters.",
      "Plug the adapter into the socket under the dash, on the driver's side.",
      "Turn the ignition on. The engine can stay off.",
      "For a USB adapter, plug it into your computer. For an older Bluetooth adapter, pair it in your computer's settings first.",
      { real: "Open Connect a car, pick your adapter in the list the browser shows, and wait while it reads the VIN and counts the codes." },
    ],
    note: "Wi-Fi adapters and ENET cables cannot be used from a browser. It only reads, and it has not been tried on a real car yet.",
    link: ["Connect a car", "#connect"],
    related: ["adapter", "obd", "cable", "vin"],
  },
  {
    id: "read-faults",
    title: "Read faults",
    icon: "engine",
    about: "See which codes the car has stored.",
    like: "Like asking for the notes in your medical file before you decide on any treatment.",
    steps: [
      "Connect the car, then open Scan. It asks each control unit in turn and saves the result.",
      "Open Engine memory for the engine's stored codes, and Pending for problems seen once but not confirmed.",
      "Information memory holds side notes the car made without a warning lamp. Permanent shows emissions codes only the car can remove.",
      "Look a code up in Common issues here, or hover over a word for a short explanation.",
    ],
    note: "A code points at a system, not always at the part that failed. Read it as a clue, then check the car.",
    link: ["Scan", "#scan"],
    related: ["dtc", "engine-memory", "pending-codes", "info-memory"],
  },
  {
    id: "clear-faults",
    title: "Clear faults",
    icon: "refresh",
    about: "Erase stored codes, and what to expect afterwards.",
    like: "Like wiping a whiteboard: the notes go, but whatever caused them is still there.",
    steps: [
      "Read and write down the codes first, so you know what the car was telling you.",
      "Fix the cause. Clearing repairs nothing, and the code returns if the problem is still there.",
      { real: "Clear one control unit at a time, or use a hard clear for the whole car." },
      "Read again after a short drive to see whether anything came back.",
    ],
    note: "Permanent codes cannot be cleared by any tool.",
    realNote: "The browser cannot clear codes. Clearing is in the Mac app's Pro mode, on a simulated car so far.",
    related: ["clear", "hard-clear", "readiness", "permanent-codes"],
  },
  {
    id: "hard-clear",
    title: "What a hard clear is",
    icon: "wrench",
    about: "The difference between clear and hard clear.",
    like: "Like emptying every wastebasket in the house, not just the one in the hall.",
    steps: [
      "A clear removes the stored codes in one control unit.",
      "A hard clear does it for the whole car, and also erases the history saved with each code.",
      "After a hard clear the readiness tests start again, so the car needs a drive before some emissions checks will pass.",
      "Use it when codes keep coming back as ghosts, not as a way to hide a fault.",
    ],
    note: "Only in the Mac app's Pro mode, on a simulated car so far.",
    real: true,
    related: ["hard-clear", "clear", "readiness", "freeze"],
  },
  {
    id: "log-data",
    title: "Log data",
    icon: "chart",
    about: "Record live values and look at them as a graph.",
    like: "Like a flight recorder: it keeps the numbers so you can look at them afterwards.",
    steps: [
      "Connect the car and open Sensors to see live values with their low and high.",
      "Pick the sensors you care about, then press record. Stop when you have enough.",
      "Open Log reader to view a saved recording as a graph and gauges.",
      "Download a recording as a CSV file to open in a spreadsheet.",
    ],
    note: "Recordings stay in this browser. Clearing the browser's data removes them.",
    link: ["Sensors", "#sensors"],
    related: ["vault", "freeze", "obd", "battery-status"],
  },
  {
    id: "back-up",
    title: "Back up before a change",
    icon: "backup",
    about: "Keep a copy of the settings from before you change anything.",
    like: "Like photographing a shelf before you rearrange it, so you can put everything back.",
    steps: [
      "The coding pages make a backup automatically before each change.",
      "Open Backups to see them, with the date and what was changed.",
      "Download a backup as a file to keep a second copy away from the browser.",
      "To undo a change, restore the backup from the same page.",
    ],
    note: "Backups live in this browser. If you clear its data they are gone, so download the ones you care about.",
    link: ["Backups", "#backups"],
    related: ["backup", "coding", "vault", "retrofit"],
  },
  {
    id: "history-and-backup",
    title: "History and backup",
    icon: "clock",
    about: "Keep a record of each car you work on, and a locked copy of it somewhere else.",
    like: "Like a workshop job card that fills itself in, plus a photocopy kept in a different building.",
    steps: [
      "Connect the car in the Mac app's Pro mode. As soon as it answers, OpenDiag reads its codes, its mileage and the coding data it can read, and keeps them. Nothing is written to the car.",
      "Open Car history. The line at the top says whether the record checks out. If it is red, leave the files as they are and do not add to them.",
      "Press Scan the car now before you start work, so the car's starting point is on record.",
      "Do the job. If you clear codes, the list from before the clear stays in the history.",
      "Scan again when you finish. Tick the two scans in the Scans list to see what is new, what is gone and what changed.",
      "When the job is done, type any notes and press Save the car report. It makes one printable page of the newest finished scan. What is on it is listed below.",
      "Read each code under Codes over time. Failing now means the check is failing in the latest scan. Warning lamp requested means the module asked for a lamp, and it counts as serious. Failed, not failing right now means it failed this drive or since the last clear. Pending means it was seen but not confirmed. Stored means it is in memory and was not failing in that scan. Not re-checked yet and Listed mean the module did not say, so treat them as unknown, not as fine.",
      "Look at the mileage. Unknown means the car did not give one, and OpenDiag never fills it in. A red note means the car reported a lower number than before.",
      "Open Backup file, pick the car, choose a passphrase of at least 12 characters and type it twice. Tick Include the car history, then save. The app reads the file back and opens it again to check it.",
      "Move the file off this computer, to a USB drive or a cloud folder. Keep the passphrase somewhere else, such as a password manager or on paper.",
      "To restore on a new computer, open the file before you connect the car there. Pick Look inside to check it, then Restore the copies. Nothing is sent to a car.",
    ],
    parts: [
      {
        heading: "What a mileage drop can mean",
        lines: [
          "A different module answered this time. The cluster, the front electronics module and the engine computer can each hold a figure, and they do not always match.",
          "A module was replaced, swapped or recoded, and its figure was set again.",
          "One reading was in miles and the other in kilometres.",
          "One scan was only partly read, or the car gave no figure that time.",
          "OpenDiag shows what the car reported and does not say why. Write down what you know about the car, and let the customer see the note.",
        ],
      },
      {
        heading: "The printable car report",
        lines: [
          "OpenDiag saves a car report as one web page. In the Mac app, open Car history and press Save the car report. On the website, open a finished scan and press Save the car report. Open the file in a browser, print it, or choose Save as PDF.",
          "The page holds the car and its car number (VIN), the date and time of the scan, the mileage if the car gave one and which module gave it, the modules that answered, and every code, worst first, with its state in words. A notes box holds what you typed. Nothing in the notes is read from the car.",
          "Emissions codes are on it like any other. Modules that did not answer are listed as Not read, never as no codes. If the car gave no mileage, it says Not reported by this car.",
          "It says it is a read-only scan. Its last note reads: This report lists what the car's computers reported on the date shown. It is a record, not a diagnosis. A cleared code can return. Made by OpenDiag from a scan that only read.",
          "It does not hold a workshop name, a job number, the work you did, a before and after, or signature lines. Add those by hand on the printed copy, or type them into the notes.",
          "A scan that did not finish makes no report in the website, and the Mac app uses the newest scan that did finish.",
        ],
      },
      {
        heading: "What never goes on a report",
        lines: [
          "A promise that a repair will last, or that a cleared code will not return.",
          "Any word that tells the customer the car is fine to drive. The report cannot know that.",
          "No faults for a module that did not answer. Write Not read.",
          "Any mileage other than what the car reported. Print the figure as it came, with its source.",
          "A reason for a mileage drop that the car did not report.",
        ],
      },
      {
        heading: "Where to keep the file",
        lines: [
          "One copy on a USB drive kept away from the workshop computer, and one in a cloud folder. The passphrase lock protects both.",
          "Never keep the passphrase in the same folder as the file.",
          "A lost passphrase cannot be recovered by anyone, including us. Without it the file stays shut.",
          "If a laptop is stolen, the file is still locked, but the saved copies and history on the laptop are plain files. Turn on the Mac's disk encryption (FileVault) so they are locked too.",
          "Name the file with the job number and leave the car number out of the name, because the name is not locked and tells a stranger which car it is.",
        ],
      },
    ],
    note: "Only in the Mac app's Pro mode, on a simulated car so far. History and the backup file stay on your computer unless you move them. Nothing here has been tried on a real car.",
    real: true,
    related: ["dtc", "clear", "vin", "backup", "vault", "module"],
  },
  {
    id: "coding-pages",
    title: "What the coding pages mean",
    icon: "sliders",
    about: "Reading the labels on the Change pages.",
    like: "Like the labels on a switchboard: they say what each switch does, and which ones are wired to anything.",
    steps: [
      "Not possible yet: the feature is listed, but this app cannot change it on a real car.",
      "Read only: the app can show the value but not alter it.",
      "Needs hardware: a setting cannot create the part. You fit the equipment first, then code it.",
      "Not offered: we choose not to offer it, such as airbag or immobiliser changes. The page says why.",
      "The values shown come from a simulated car. They are not read from a real one.",
    ],
    link: ["Lighting", "#lighting"],
    related: ["coding", "retrofit", "simulated", "airbag"],
  },
];
