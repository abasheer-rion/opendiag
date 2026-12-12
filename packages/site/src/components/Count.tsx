import { useRef } from "react";
import { CountUp } from "@opendiag/ui";
import { useInView } from "../lib/hooks.ts";

const whole = (v: number) => String(Math.round(v));

/** A whole number that counts up once, the first time it is on screen. Screen readers get the final number at once. */
export function Count({ to }: { to: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref);
  return (
    <span ref={ref}>
      <span className="sr-only">{to}</span>
      <span aria-hidden="true">{seen ? <CountUp value={to} format={whole} /> : "0"}</span>
    </span>
  );
}
