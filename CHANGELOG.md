# Changelog

Version 0.1.0 is the first numbered version. Nothing has been tried on a real adapter or car ([what was tested](docs/tested.md)).

## 19 December 2026

- ENET in the browser: `opendiag helper` runs on the same PC (127.0.0.1 only, fresh pairing code, allow-listed origins, read-only fixed calls over HTTP/WebSocket) and the web app pairs with it to find and read an ENET adapter. Not yet tried on a real car.
- Desktop app (Windows, Mac, Linux): ENET cable or WiFi is now the first choice, with Find and connect (discovery, no address to type), manual address, Doctor, scan, faults and live data read-only over HSFZ. Demo cars are labelled SIMULATED. Doctor now treats a module refusal as an answer and tries the next module instead of blaming another app. Not yet tried on a real car.

## 18 December 2026

- New Library page in the sidebar, laid out as one index of cards: words by topic, cars by family, common issues by system and how-to guides. Every entry has its own page with a simple explanation, an everyday comparison and a precise version.

## 17 December 2026

- New plain dark look with widget tiles, and fewer flashes while moving around.
- Logging a service is a three-step pop-up, and the car photo is lit like a showroom.
- Log reader shows the graph first, with a sensor picker and gauges below.

## 13 December 2026

- Traffic-light yellow, gentle text fade-ins, an account button when signed in, and a new blog with labelled posts.
- Every page and section has its own link. Adding a car you already registered opens it instead of making a second copy.
- A Scan page reads the whole car: VIN, odometer, each computer and its codes, with saved scans you can open, copy, download and delete. Not yet tried on a real car.
- A Sensors page shows live values with low and high, a reset, and CSV recording.
- The Faults pages and Overview show what the last scan found.
- New support and patch notes pages. The app shows its version and says when an update is ready.
- Connect a car over a USB or Bluetooth OBD adapter and read its VIN and code counts. Not yet tried on a real car.
- Optional accounts with email sign-in, and cars registered to you.
- Privacy, terms and accessibility pages, and a blog.
- A demo with a car of your choice, and a Settings page.
- Settings now has units, theme, reduce motion, opening page, notes about your car, and export or erase of this browser's data.
- Adapters are listed by name, with more Bluetooth ones.
- Export a fault list as CSV, view saved data logs as charts, and choose which sensors and modules to read.

## 12 December 2026

- New web app for the F30, running on a simulated car.
- Documents, service log, car photos with credits, and report export.

## 11 December 2026

- A rebuilt website with a shared look.

## 10 December 2026

- Connection check and adapter search.
- Health report export, live gauges and CSV recording.

## 6 December 2026

- First Mac app, and a made-up demo car.
- A new app design with less text.

## 5 December 2026

- BMW and MINI chassis and module tables, and offline VIN decoding.
- Bluetooth LE support for the OBDLink CX. Not tried on hardware.

## 24 November 2026

- First read-only app in the browser.
- Freeze frames, readiness checks, fault meanings and saved backups.

## 19 November 2026

- Project started: read-only diagnostics, a simulator and a command-line tool.
