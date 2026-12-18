// Short how-to guides, in our own words. They describe what this app does today; nothing here has been tried on a real car.
export interface Guide {
  id: string;
  title: string;
  icon: string;
  /** One line that says what the guide is for. */
  about: string;
  steps: readonly string[];
  /** Something to know before starting. */
  note?: string;
  link?: readonly [label: string, href: string];
}

export const GUIDES: readonly Guide[] = [
  {
    id: "connect",
    title: "Connect an adapter",
    icon: "obd",
    about: "Link this browser to your car so it can read.",
    steps: [
      "Use Chrome or Edge on a computer. Other browsers cannot talk to adapters.",
      "Plug the adapter into the socket under the dash, on the driver's side.",
      "Turn the ignition on. The engine can stay off.",
      "For a USB adapter, plug it into your computer. For an older Bluetooth adapter, pair it in your computer's settings first.",
      "Open Connect a car, pick your adapter in the list the browser shows, and wait while it reads the VIN and counts the codes.",
    ],
    note: "Wi-Fi adapters and ENET cables cannot be used from a browser. It only reads, and it has not been tried on a real car yet.",
    link: ["Connect a car", "#connect"],
  },
  {
    id: "read-faults",
    title: "Read faults",
    icon: "engine",
    about: "See which codes the car has stored.",
    steps: [
      "Connect the car, then open Scan. It asks each control unit in turn and saves the result.",
      "Open Engine memory for the engine's stored codes, and Pending for problems seen once but not confirmed.",
      "Information memory holds side notes the car made without a warning lamp. Permanent shows emissions codes only the car can remove.",
      "Look a code up in Common issues here, or hover over a word for a short explanation.",
    ],
    note: "A code points at a system, not always at the part that failed. Read it as a clue, then check the car.",
    link: ["Scan", "#scan"],
  },
  {
    id: "clear-faults",
    title: "Clear faults",
    icon: "refresh",
    about: "Erase stored codes, and what to expect afterwards.",
    steps: [
      "Read and write down the codes first, so you know what the car was telling you.",
      "Fix the cause. Clearing repairs nothing, and the code returns if the problem is still there.",
      "Clear one control unit at a time, or use a hard clear for the whole car.",
      "Read again after a short drive to see whether anything came back.",
    ],
    note: "The browser cannot clear codes. Clearing is in the Mac app's Pro mode, on a simulated car so far. Permanent codes cannot be cleared by any tool.",
  },
  {
    id: "hard-clear",
    title: "What a hard clear is",
    icon: "wrench",
    about: "The difference between clear and hard clear.",
    steps: [
      "A clear removes the stored codes in one control unit.",
      "A hard clear does it for the whole car, and also erases the history saved with each code.",
      "After a hard clear the readiness tests start again, so the car needs a drive before some emissions checks will pass.",
      "Use it when codes keep coming back as ghosts, not as a way to hide a fault.",
    ],
    note: "Only in the Mac app's Pro mode, on a simulated car so far.",
  },
  {
    id: "log-data",
    title: "Log data",
    icon: "chart",
    about: "Record live values and look at them as a graph.",
    steps: [
      "Connect the car and open Sensors to see live values with their low and high.",
      "Pick the sensors you care about, then press record. Stop when you have enough.",
      "Open Log reader to view a saved recording as a graph and gauges.",
      "Download a recording as a CSV file to open in a spreadsheet.",
    ],
    note: "Recordings stay in this browser. Clearing the browser's data removes them.",
    link: ["Sensors", "#sensors"],
  },
  {
    id: "back-up",
    title: "Back up before a change",
    icon: "backup",
    about: "Keep a copy of the settings from before you change anything.",
    steps: [
      "The coding pages make a backup automatically before each change.",
      "Open Backups to see them, with the date and what was changed.",
      "Download a backup as a file to keep a second copy away from the browser.",
      "To undo a change, restore the backup from the same page.",
    ],
    note: "Backups live in this browser. If you clear its data they are gone, so download the ones you care about.",
    link: ["Backups", "#backups"],
  },
  {
    id: "coding-pages",
    title: "What the coding pages mean",
    icon: "sliders",
    about: "Reading the labels on the Change pages.",
    steps: [
      "Not possible yet: the feature is listed, but this app cannot change it on a real car.",
      "Read only: the app can show the value but not alter it.",
      "Needs hardware: a setting cannot create the part. You fit the equipment first, then code it.",
      "Not offered: we choose not to offer it, such as airbag or immobiliser changes. The page says why.",
      "The values shown come from a simulated car. They are not read from a real one.",
    ],
    link: ["Lighting", "#lighting"],
  },
];
