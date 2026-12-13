import { useEffect, useState, useSyncExternalStore } from "react";
import type { CarSource, CarState } from "./car-ui.ts";
import type { CodeText } from "./results.ts";

export function useCarState(source: CarSource): CarState {
  useEffect(() => source.refresh(), [source]);
  return useSyncExternalStore(source.subscribe, source.getState);
}

/** The code descriptions are large, so they load only when a page with codes is opened. */
export function useCodeText(): CodeText {
  const [table, setTable] = useState<CodeText>({});
  useEffect(() => {
    let gone = false;
    void import("virtual:opendiag-dtc").then((m) => { if (!gone) setTable(m.default); }, () => undefined);
    return () => { gone = true; };
  }, []);
  return table;
}
