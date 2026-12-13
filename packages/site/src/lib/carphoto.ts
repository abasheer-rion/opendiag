// Which picture a car gets. Pure, so tests can run it without a browser.

export interface CarPicture {
  file: string;
  title: string;
  author: string;
  license: string;
  licenseUrl?: string;
  source: string;
  width: number;
  height: number;
  /** Which side of the picture the nose points to. */
  faces?: "left" | "right" | "headon";
}

export type Shape = "sedan" | "suv" | "coupe";

/** The car the simulated features are modelled on. */
export const DEFAULT_CODE = "F30";

export function pictureFor(manifest: Readonly<Record<string, CarPicture>>, code: string): CarPicture | undefined {
  return Object.hasOwn(manifest, code) ? manifest[code] : undefined;
}

/** The outline drawn when there is no photo, guessed from the model names. */
export function shapeFor(models: readonly string[]): Shape {
  const m = models[0] ?? "";
  if (/^i?X/.test(m)) return "suv";
  return /^(Z|M?[2468]\b)/.test(m) ? "coupe" : "sedan";
}

/** A remembered choice, only if that car is still listed. */
export function pickCode(stored: string | null | undefined, codes: readonly string[]): string {
  return stored && codes.includes(stored) ? stored : DEFAULT_CODE;
}
