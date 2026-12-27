// The cards on the download page. A platform with no built file is `available: false` and carries no link, size or checksum.
import { DOWNLOAD } from "./download.ts";

export interface Build {
  version: string;
  file: string;
  url: string;
  sha256: string;
  bytes: number;
  released: string;
}

interface Card {
  id: "mac-silicon" | "mac-intel" | "windows";
  os: "mac" | "windows";
  name: string;
  chip: string;
}

export type Platform = Card & ({ available: true; build: Build } | { available: false });

export const PLATFORMS: readonly Platform[] = [
  { id: "mac-silicon", os: "mac", name: "Mac", chip: "Apple silicon", available: true, build: DOWNLOAD },
  { id: "mac-intel", os: "mac", name: "Mac", chip: "Intel", available: false },
  { id: "windows", os: "windows", name: "Windows", chip: "64-bit PC", available: false },
];
