import { useSyncExternalStore } from "react";
import { Segmented, getThemeChoice, setTheme, subscribeTheme } from "@opendiag/ui";

/** The one place the theme is chosen. Kept in this browser, signed in or not. */
export function ThemePick() {
  const choice = useSyncExternalStore(subscribeTheme, getThemeChoice);
  return <Segmented label="Theme" value={choice} onChange={setTheme} options={[["system", "System"], ["light", "Light"], ["dark", "Dark"]]} />;
}
