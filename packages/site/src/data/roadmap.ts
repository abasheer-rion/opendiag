// Everything on /roadmap/. To move something along, change its stage. No dates, and nothing is
// "done" on a real car until docs/tested.md says so.
export const STAGES = [
  { id: "done", title: "Done", say: "Built, and tried only on practice cars.", icon: "check" },
  { id: "now", title: "Now", say: "What we are working on.", icon: "wrench" },
  { id: "next", title: "Next", say: "What comes after.", icon: "compass" },
  { id: "later", title: "Later", say: "Where we want to be.", icon: "road" },
] as const;

export type StageId = (typeof STAGES)[number]["id"];
export interface RoadItem { stage: StageId; area: string; title: string; say: string }

export const GOAL = "One free, open tool that anyone can use to understand their car, and to help someone else with theirs.";

export const ROADMAP: readonly RoadItem[] = [
  { stage: "done", area: "BMW F30", title: "Read the car", say: "Fault codes, live sensors, a whole-car scan, history and a printable report." },
  { stage: "done", area: "Web app", title: "Try it in a browser", say: "A made-up demo car, plus USB and Bluetooth adapters that are not yet tried on a car." },
  { stage: "done", area: "Mac", title: "Mac app beta", say: "An unsigned beta for Apple silicon that you can download." },
  { stage: "done", area: "Coding", title: "Coding practice", say: "A backup comes first. Changes have only been tried on a practice car." },
  { stage: "now", area: "BMW F30", title: "Ready for a real car", say: "Getting the checks, adapters and steps ready for a first read-only try." },
  { stage: "next", area: "BMW F30", title: "First real car", say: "Read a real F30, fix what breaks and write down what worked." },
  { stage: "next", area: "Coding", title: "Practise on a spare part", say: "Try changes and restores on a spare module on a desk, not in a car." },
  { stage: "next", area: "Windows", title: "Windows app", say: "The same app for Windows. Nothing to download yet." },
  { stage: "later", area: "BMW", title: "More F-series cars", say: "Each model needs its own checks." },
  { stage: "later", area: "Other makes", title: "Mercedes, then Toyota and Lexus", say: "Today there are standard codes and a few maker code meanings, none tried on a car." },
  { stage: "later", area: "Phone", title: "Android, then iPhone", say: "Reading only, to begin with." },
  { stage: "later", area: "MCP", title: "Connect your own AI tools", say: "An aim. There is nothing to connect to yet." },
];
