import { useRef } from "react";
import { useCountUp, useInView } from "../lib/hooks.ts";

/** A whole number that counts up once, the first time it is on screen. */
export function CountUp({ to, ms = 700 }: { to: number; ms?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref);
  const v = useCountUp(to, seen, ms);
  return (
    <span ref={ref}>
      <span className="sr">{to}</span>
      <span aria-hidden="true">{v}</span>
    </span>
  );
}
