// All page copy that is not a table. Written for this site. Nothing here claims real-world testing.

export const REPO = "https://github.com/abasheer-rion/opendiag";
export const BLOB = `${REPO}/blob/main`;

/** What it does today. Each line names a thing a person can do now, not a plan. */
export const CAN = [
  { icon: "engine", title: "Read faults and live values", say: "On a BMW F30 over an ENET cable. Fault codes in plain words, and the values you choose to watch." },
  { icon: "module", title: "Scan the whole car", say: "Asks every module who it is and what it has stored, then lists the answers together." },
  { icon: "clock", title: "Keep the car's history", say: "Each scan, each code and the mileage the car reported, with a trend. A drop in mileage shows as a red notice." },
  { icon: "backup", title: "Make an encrypted backup file", say: "Your saved copies in one file, locked with your passphrase." },
  { icon: "gauge", title: "Log values and test limits", say: "Record chosen values, then check them against a limit you set, such as battery voltage staying above 12 V." },
  { icon: "wrench", title: "Guide a coding job on the body module", say: "A verified backup first, a dry run on a copy, then the change, read back. If anything is unexpected the saved copy is put back by itself." },
  { icon: "eye", title: "Show expert read-only views", say: "Frames and coding data laid out for people who want to look closer. Looking only." },
  { icon: "flask", title: "Run without a car", say: "Practice mode runs everything against a pretend car, so you can learn the screens with nothing plugged in." },
] as const;

/** What it does not do, and what is still unknown. The last line is the one that matters most. */
export const CANNOT = [
  { icon: "chip", title: "Flash or reprogram control units, or unlock them", say: "Not built and not planned." },
  { icon: "lock", title: "Attack security keys", say: "Nothing here gets around a protection the car has on purpose." },
  { icon: "road", title: "Change mileage", say: "We show the mileage the car reports and flag a drop. We never write it." },
  { icon: "shield", title: "Hide emissions or airbag codes", say: "Faults show as the car reports them. There is no setting that hides airbag or emissions ones." },
  { icon: "car", title: "Work on other brands yet", say: "BMW F30 first. Other makes get generic engine codes and live data, nothing more, for now." },
  { icon: "wifiOff", title: "Code over Wi-Fi or Bluetooth", say: "Reading can use some USB and Bluetooth adapters in the web app. Coding is built around a wired ENET cable, because a link that drops mid-job is the case we worry about most." },
  { icon: "alert", title: "Claim it has run on a real car", say: "It has not. Every timing limit is a guess until it has.", warn: true },
] as const;

/** Why we are building it. Under 120 words in all. */
export const WHY = [
  "We think owners should be able to read and understand their own car. Too often that knowledge sits behind closed tools.",
  "So OpenDiag is free and open source. Anyone can read the code and check what it does.",
  "We are early, and we will get things wrong. That is why this page lists what we cannot do, and why guards come before features: a coding change has to pass every check before anything is written.",
  "If you try it, tell us what happened.",
] as const;

export const HOW = [
  { title: "Try the demo", say: "Open the web app and look around a made-up car. No account needed." },
  { title: "Read your car", say: "Add your car, then read its fault codes and live data with an adapter." },
  { title: "Code it with guards", say: "The Mac app (beta) checks each coding change before it writes. Not yet tried on a real car." },
] as const;

export const BRANDS = [
  { name: "BMW", status: "Main focus", say: "Modules, fault codes, live data and car list from E36 to G-series." },
  { name: "Mercedes-Benz", status: "Planned", say: "Standard engine codes and live data for now." },
  { name: "Toyota and Lexus", status: "Planned", say: "Standard engine codes and live data for now." },
] as const;

export const HELP = [
  { title: "Try it on your car", say: "Tell us your adapter, car and what happened." },
  { title: "Write code", say: "TypeScript. Web, Mac, and next Windows and phones." },
  { title: "Share knowledge", say: "Fault meanings and coding you have checked yourself." },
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
  { q: "Do I need an account?", a: "No. It keeps your cars with you on other devices." },
  { q: "I tried it on a car.", a: "Open a GitHub issue with the adapter, car and result. Leave out the VIN." },
];
