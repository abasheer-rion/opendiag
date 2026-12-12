import { useEffect, useState } from "react";
import { READY_AT, SCAN_BATCHES, SCAN_MS, STEP_AT } from "../../data/demo.ts";

export interface ConnectState {
  /** 0 to 3 while connecting, 4 when every step is done. */
  step: number;
  /** How many module names have appeared. */
  shown: number;
  ready: boolean;
}

/** Plays the fake connect sequence on a timer. A new `run` starts it again. Reduced motion skips straight to the end. */
export function useConnect(run: number, total: number, reduced: boolean): ConnectState {
  const [s, setS] = useState<ConnectState>({ step: 0, shown: 0, ready: false });
  useEffect(() => {
    const ids: number[] = [];
    const at = (ms: number, next: ConnectState) => ids.push(window.setTimeout(() => setS(next), ms));
    if (reduced) {
      if (run > 0) setS({ step: 0, shown: 0, ready: false });
      at(120, { step: 4, shown: total, ready: true });
    } else {
      setS({ step: 0, shown: 0, ready: false });
      STEP_AT.forEach((ms, i) => at(ms, { step: i, shown: 0, ready: false }));
      for (let b = 1; b <= SCAN_BATCHES; b++) {
        const shown = Math.ceil((total / SCAN_BATCHES) * b);
        at(STEP_AT[3] + (SCAN_MS / SCAN_BATCHES) * (b - 0.4), { step: 3, shown, ready: false });
      }
      at(STEP_AT[3] + SCAN_MS, { step: 4, shown: total, ready: false });
      at(READY_AT, { step: 4, shown: total, ready: true });
    }
    return () => ids.forEach((id) => window.clearTimeout(id));
  }, [run, total, reduced]);
  return s;
}
