import type { CSSProperties } from "react";

/** Style prop that only sets CSS custom properties. React applies these through the CSSOM, which the site policy allows. */
export function vars(v: Record<string, string | number>): CSSProperties {
  return v as CSSProperties;
}
