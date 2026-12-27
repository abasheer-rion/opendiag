// What changed in each version of the app, newest first. The first one is open on the download page.
export const APP_NOTES: readonly { version: string; released: string; notes: readonly string[] }[] = [
  { version: "0.1.0-beta.3", released: "26 December 2026", notes: [
    "Sensor recording, with replay and threshold tests.",
    "A secured car link: the app remembers your adapter and car, and refuses strangers.",
    "Retries and clear errors. Tried with simulated failures only.",
    "A printable car report after a finished scan.",
  ] },
  { version: "0.1.0-beta.2", released: "26 December 2026", notes: [
    "History of each car's scans, codes and reported mileage.",
    "A backup file locked with your passphrase.",
  ] },
  { version: "0.1.0-beta.1", released: "25 December 2026", notes: [
    "The first Mac download.",
  ] },
];
