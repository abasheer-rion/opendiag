// Which build this is. Vite writes both values in; tests and tools that run without it see "dev".
declare const __APP_VERSION__: string;
declare const __BUILD_ID__: string;

export interface Build { version: string; build: string }

export const BUILD: Build = {
  version: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev",
  build: typeof __BUILD_ID__ === "string" ? __BUILD_ID__ : "dev",
};

/** What goes into a report. Version, build and browser only: never a VIN or an email address. */
export const reportDetails = (browser: string, b: Build = BUILD): string =>
  `OpenDiag\nVersion: ${b.version}\nBuild: ${b.build}\nBrowser: ${browser}`;
