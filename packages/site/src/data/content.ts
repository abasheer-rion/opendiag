// All page copy that is not a table. Written for this site. Nothing here claims real-world testing.

export const REPO = "https://github.com/abasheer-rion/opendiag";
export const BLOB = `${REPO}/blob/main`;

/** What it does today. Each line names a thing a person can do now, not a plan. */
export const CAN = [
  { icon: "engine", title: "Read faults and live values", say: "Fault codes in plain words, on a BMW F30 over an ENET cable." },
  { icon: "module", title: "Scan the whole car", say: "Every module, in one list." },
  { icon: "clock", title: "Keep the car's history", say: "Codes and mileage over time, with an encrypted backup file." },
  { icon: "gauge", title: "Log live values", say: "Record them and check them against your own limits." },
  { icon: "wrench", title: "Guide a coding job on the body module", say: "Backup first. If a step fails, the app tries to put the saved copy back and says so if it could not." },
  { icon: "flask", title: "Practice without a car", say: "Every screen works with nothing plugged in." },
] as const;

/** What it does not do, and what is still unknown. The last line is the one that matters most. */
export const CANNOT = [
  { icon: "chip", title: "Flash or unlock control units", say: "Not built and not planned." },
  { icon: "road", title: "Change mileage or hide faults", say: "Mileage is only read. Airbag and emissions codes always show." },
  { icon: "car", title: "Do much on other brands yet", say: "Generic engine codes and live data only. Coding needs a wired cable, not Wi-Fi or Bluetooth adapters." },
  { icon: "alert", title: "Claim it has run on a real car", say: "It has not yet.", warn: true },
] as const;

/** Why we are building it. Under 120 words in all. */
export const WHY = [
  "We think owners should be able to read and understand their own car. Too often that knowledge sits behind closed tools.",
  "So OpenDiag is free and open source. Anyone can read the code and check what it does.",
  "We are early, and we will get things wrong. That is why this page lists what we cannot do, and why guards come before features: a coding change has to pass every check before anything is written.",
  "If you try it, tell us what happened.",
] as const;

export const HOW = [
  { icon: "flask", title: "Try the demo", say: "Open the web app and look around a made-up car. No account and no cable needed.", visual: "demo" },
  { icon: "ethernet", title: "Plug in", say: "Reading can use some adapters. Coding is built around a wired ENET cable.", visual: "plug" },
  { icon: "obd", title: "Scan and review", say: "Every module is asked who it is and what it stored. You read the answers in plain words.", visual: "scan" },
  { icon: "backup", title: "Code with a backup", say: "The Mac app (beta) saves and checks a copy first, then changes one thing. Not yet tried on a real car.", visual: "code" },
] as const;

export type CarStatus = "Supported" | "Planned";

/** Own line drawings, not pictures of real models. "works" is what is true today; for planned cars it is only the generic part. */
export const CARS = [
  { name: "BMW F30", kind: "3 Series saloon", status: "Supported" as CarStatus, shape: "saloon", say: "The first car. Everything on this page is built for it.", works: ["Fault codes and live data", "Whole-car scan and history", "Guarded coding on the body module (Mac beta)"], note: "Practice mode only so far. Not yet tried on a real car.", link: `${BLOB}/docs/design/pro-first-car-protocol.md`, linkText: "Read the first-car protocol" },
  { name: "Other BMW F-series", kind: "Same family", status: "Planned" as CarStatus, shape: "touring", say: "Close cousins of the F30. Each needs its own check.", works: ["Generic engine codes and live data today"], note: "Nothing model-specific yet.", link: `${BLOB}/docs/archive/design/roadmap.md`, linkText: "See the roadmap" },
  { name: "Mercedes-Benz", kind: "Standard codes only", status: "Planned" as CarStatus, shape: "coupe", say: "Not started beyond the standard codes.", works: ["Generic engine codes and live data today"], note: "No model-specific data.", link: `${BLOB}/docs/archive/design/roadmap.md`, linkText: "See the roadmap" },
  { name: "Toyota and Lexus", kind: "Standard codes only", status: "Planned" as CarStatus, shape: "suv", say: "Not started beyond the standard codes.", works: ["Generic engine codes and live data today"], note: "No model-specific data.", link: `${BLOB}/docs/archive/design/roadmap.md`, linkText: "See the roadmap" },
] as const;

/** Ways to take part. No counts: how many people have done any of it is not something to boast about yet. */
export const HELP = [
  { icon: "download", title: "Try the Mac beta and tell us", say: "Say what adapter and car you used and what happened. Leave out the VIN.", link: "/download/", linkText: "Get the Mac app" },
  { icon: "database", title: "Add a car's data", say: "Fault meanings and module lists you have checked yourself, written as plain data files.", link: `${BLOB}/docs/design/pack-authoring.md`, linkText: "Read the pack guide" },
  { icon: "shield", title: "Review the safety docs", say: "Read the rules and the limits. If something is unclear or wrong, say so.", link: `${BLOB}/SAFETY.md`, linkText: "Read SAFETY.md" },
  { icon: "quote", title: "Translate the words", say: "The screens and docs are English only for now. Help with another language is welcome.", link: `${BLOB}/CONTRIBUTING.md`, linkText: "How to start" },
  { icon: "bookmark", title: "Star the repository", say: "It helps other owners find it. It costs nothing.", link: REPO, linkText: "Open the repository" },
] as const;

/** Small jobs for a first visit. All three links go to the issue list filtered by label. */
export const FIRST_ISSUES = [
  { title: "Fix a wording slip in a fault description", tag: "Words" },
  { title: "Add a test for a decoder with a made-up reply", tag: "Tests" },
  { title: "Check a doc against what the code does", tag: "Docs" },
] as const;
export const GOOD_FIRST = `${REPO}/labels/good%20first%20issue`;

/** The promises, in the plainest words. Each is also in the cannot list above. */
export const NEVER = [
  { icon: "chip", big: "Flash a control unit.", say: "No reprogramming, no unlocking." },
  { icon: "road", big: "Change the mileage.", say: "We show what the car reports and flag a drop." },
  { icon: "shield", big: "Hide an emissions or airbag fault.", say: "Faults show as the car reports them." },
] as const;

/** The top-level folders of the repository, as they are. */
export const REPO_TREE = [
  { dir: "packages/core", what: "Protocols, decoders and the coding guards" },
  { dir: "packages/ui", what: "The shared look: buttons, tokens, charts" },
  { dir: "packages/site", what: "This website and the web app" },
  { dir: "packages/desktop", what: "The Mac app" },
  { dir: "docs", what: "Design notes and the safety documents" },
] as const;

export interface Faq {
  q: string;
  a: string;
}

export const FAQS: readonly Faq[] = [
  { q: "Does it work on my car?", a: "Unknown. Nothing has been tried on a real car yet." },
  { q: "Can it change my car?", a: "The web app does no coding. The Mac app (beta) can run a guarded coding job on the BMW F30 body module, and the command-line tool can clear fault codes when asked. None of it has been tried on a real car yet." },
  { q: "Is it free?", a: "Yes. Apache-2.0." },
  { q: "Does it send my VIN anywhere?", a: "Only if you register a car to an account, or use the optional online lookup." },
  { q: "Do I need an account?", a: "No. An account only keeps your cars with you on other devices." },
  { q: "I tried it on a car.", a: "Open a GitHub issue with the adapter, car and result. Leave out the VIN." },
];
