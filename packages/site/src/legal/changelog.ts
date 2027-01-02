// Patch notes, newest first, taken from the git history. CHANGELOG.md says the same things; a test keeps them in step.
export interface Release { date: string; notes: readonly string[] }

export const CHANGES: readonly Release[] = [
  { date: "28 December 2026", notes: [
    "The Pro Expert window is easier to read. German names are now hidden unless you switch on Show German names under Settings, and search and jump still find German words. Each screen has a plain heading and one line saying what it is for, the Rules form says what a rule will do before you add it, and the frame log starts folded (Show frame log, or Ctrl+J). The command box also opens a screen or a module by its English or German name, and the hint under the Scan screen now names the right key (s). Nothing it can do to a car has changed. Not yet tried on a real car.",
    "The Mac and Windows apps now have a dark title bar, even when your computer is set to light.",
  ] },
  { date: "27 December 2026", notes: [
    "The command line tool and Pro no longer guess an area for a standard engine code that starts with P2 and has no description (an oxygen sensor code could be called hybrid drive). The website already did this.",
    "A shared link to the website now shows the OpenDiag logo and the words Open-source car diagnostic tool, in place of a screenshot, with shorter page titles and descriptions.",
    "The download page is redone: full width, one card each for Mac with Apple silicon, Mac with Intel and Windows, your own system marked, shorter opening steps and patch notes beside them, with a little motion (off with reduced motion). Only the Apple silicon build exists; Intel and Windows say Not ready yet.",
    "The home page picture now plays a short story from the start each time: faster live values and a growing data log, a sample fault, clearing it in the Mac app, a scan that confirms it, and logging again. The screens under What it looks like fill themselves in and move on by themselves. Both have a Pause button and stay still with reduced motion. It is all sample data.",
    "Website scan results are easier to read: each computer now says what it looks after (for example brakes or airbags) where the public list agrees, computers with codes come first, and whether the engine warning light is on is shown at the top. Not yet tried on a real car.",
    "After a scan of a BMW, a code from one of its other computers now shows a short note when a public service bulletin names that exact code in that computer (171 such notes, unreviewed, and a bulletin may be for another BMW model). A standard engine code with no description now says which area it belongs to. Anything else still says there is no help. Not yet tried on a real car.",
    "Every blog post has a picture again, posts no longer show label badges or author and tag links, and the foot of each page now has our logo with the links in columns.",
    "A new Roadmap page shows what is done, what we are working on, what comes next and where we want to be.",
    "A new Why page says why we are starting OpenDiag.",
    "The car on the Overview now stands on a low stand with shadows under its tyres instead of floating.",
    "The Overview service tile shows three items, most urgent first, each green, yellow or red with a word. For your own car it uses only what you logged, judged against usual intervals.",
    "The Overview lists the last faults and steps through them one row at a time. It stops when you point at it, and stands still if you turned motion off.",
    "The top bar now stays in view while you scroll, and the signed-in circle has more room.",
    "Fixed the website layout: the cards under What it can and cannot do, the download, legal and error pages, and the signed-in button had lost their styling on most screens. The can and cannot list is shorter.",
  ] },
  { date: "26 December 2026", notes: [
    "Download OpenDiag Pro 0.1.0-beta.3 for Apple silicon. It adds sensor recording with replay and threshold tests, a secured car link (the app remembers your adapter and car and refuses strangers), retries and clear error messages when a request fails (tried with simulated failures), and a printable car report. Still an unsigned beta that has not been tried on a real car. beta.2 stays on the download page as the previous version.",
    "Download OpenDiag Pro 0.1.0-beta.2 for Apple silicon. It adds History (a record of each car's scans, codes and reported mileage) and Backup (one file of your saved copies, locked with your passphrase), plus a mechanic guide on the website, in the Library under How to (it is not inside the Mac app). Still an unsigned beta that has not been tried on a real car. beta.1 stays on the download page as the previous version.",
    "A printable car report. After a finished scan, press Save the car report (in Pro under Car history, and on the website on a finished scan) to save one web page you can print or save as a PDF. It shows the car and its VIN, the date of the scan, the modules that answered, every code worst first with emissions codes included, and the mileage only if the car gave one, with where it came from. It says it is a read-only scan, leaves a box for your own notes, and makes no request to anything. Not yet tried on a real car.",
    "The home sections below the picture are redesigned: a story line with one large sentence, a four-step flow with small drawings and a line that draws in once, car cards with their own line drawings and clear Supported and Planned labels, a band of what we will never do, ways to help with a short first-jobs list, an open-source band with a repository tree, and questions as a searchable accordion",
    "A new home page: a bold left-aligned headline beside a picture of the dashboard (sample values that update on their own, marked as sample data), a section below it where a short description and a small window fade between logging, Pro coding and the overview by themselves (with a Pause button), a section on what it can and cannot do, a short note on why we are building it. The top bar now floats and frosts as you scroll. Every button in the website, the web app and the Pro window now comes from one shared set, and the brand colour is the amber of the logo. The Mac app is still an unsigned beta that has not been tried on a real car.",
    "Blog posts, the Library guides, the legal pages and the Mac app page now share one reading style: breadcrumbs, a 720px text column, readable code and tables, links to the newer and older post, and a footer in the same type as the top bar. A hovered picture zooms gently (off with reduced motion). The page no longer jumps when the fonts load or the Pause button is hidden. Top bar links and buttons match the reference at 34px, 9px corners.",
  ] },
  { date: "25 December 2026", notes: [
    "Pro has a Logging screen (not yet tried on a real car): pick a profile, record sensor values at a limited pace, watch them with lowest and highest, and keep the recording. Recordings are never edited or deleted for you, can be looked at again as a clearly marked replay, and can be tested against limits you can change. A test reports the numbers it measured and never says what is wrong. The built-in profiles use placeholder identifiers and guessed limits until they are read on a real car. A test that had to leave out readings outside the usual range says so instead of passing quietly. It only reads.",
    "Pro keeps a history of each car: every scan with its codes and the mileage the car reported, when a code was cleared and when it came back, and who last coded each module. A drop in mileage shows as a red notice. A new Backup file page seals your saved copies into one file locked with your passphrase. A real car gets a read-only backup when it connects. Not yet tried on a real car.",
    "A Mac app page: download OpenDiag Pro 0.1.0-beta.1 for Apple silicon, with a checksum to verify it and the steps to open an unsigned app. It is a beta and has not been tried on a real car.",
    "A new How-to guide, History and backup, takes a mechanic through the car history and the locked backup file, step by step, with a report layout to follow by hand (the app does not print a report yet), what a mileage drop can mean and where to keep the file. The history now tells a code that is failing now from one that is only stored or pending, shows the code bytes the module gave, and says plainly when a restore did not add the car history because the computer already had one.",
  ] },
  { date: "18 December 2026", notes: [
    "New Library page in the sidebar, laid out as one index of cards: words by topic, cars by family, common issues by system and how-to guides. Every entry has its own page with a simple explanation, an everyday comparison and a precise version.",
  ] },
  { date: "17 December 2026", notes: [
    "New plain dark look with widget tiles, and fewer flashes while moving around.",
    "Logging a service is a three-step pop-up, and the car photo is lit like a showroom.",
    "Log reader shows the graph first, with a sensor picker and gauges below.",
  ] },
  { date: "13 December 2026", notes: [
    "Traffic-light yellow, gentle text fade-ins, an account button when signed in, and a new blog with labelled posts.",
    "Every page and section has its own link. Adding a car you already registered opens it instead of making a second copy.",
    "A Scan page reads the whole car: VIN, odometer, each computer and its codes, with saved scans you can open, copy, download and delete. Not yet tried on a real car.",
    "A Sensors page shows live values with low and high, a reset, and CSV recording.",
    "The Faults pages and Overview show what the last scan found.",
    "New support and patch notes pages. The app shows its version and says when an update is ready.",
    "Connect a car over a USB or Bluetooth OBD adapter and read its VIN and code counts. Not yet tried on a real car.",
    "Optional accounts with email sign-in, and cars registered to you.",
    "Privacy, terms and accessibility pages, and a blog.",
    "A demo with a car of your choice, and a Settings page.",
    "Settings now has units, theme, reduce motion, opening page, notes about your car, and export or erase of this browser's data.",
    "Adapters are listed by name, with more Bluetooth ones.",
    "Export a fault list as CSV, view saved data logs as charts, and choose which sensors and modules to read.",
  ] },
  { date: "12 December 2026", notes: [
    "New web app for the F30, running on a simulated car.",
    "Documents, service log, car photos with credits, and report export.",
  ] },
  { date: "11 December 2026", notes: ["A rebuilt website with a shared look."] },
  { date: "10 December 2026", notes: [
    "Connection check and adapter search.",
    "Health report export, live gauges and CSV recording.",
  ] },
  { date: "6 December 2026", notes: [
    "First Mac app, and a made-up demo car.",
    "A new app design with less text.",
  ] },
  { date: "5 December 2026", notes: [
    "BMW and MINI chassis and module tables, and offline VIN decoding.",
    "Bluetooth LE support for the OBDLink CX. Not tried on hardware.",
  ] },
  { date: "24 November 2026", notes: [
    "First read-only app in the browser.",
    "Freeze frames, readiness checks, fault meanings and saved backups.",
  ] },
  { date: "19 November 2026", notes: ["Project started: read-only diagnostics, a simulator and a command-line tool."] },
];
