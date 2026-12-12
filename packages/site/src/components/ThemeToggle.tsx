import { useState } from "react";
import { IconButton, getTheme, setTheme, type Theme } from "@opendiag/ui";

/** Dark is the default. The choice is remembered in this browser only. */
export function ThemeToggle() {
  const [t, setT] = useState<Theme>(getTheme());
  const flip = () => {
    const n: Theme = t === "dark" ? "light" : "dark";
    setTheme(n);
    setT(n);
  };
  return <IconButton icon={t === "dark" ? "sun" : "moon"} label={t === "dark" ? "Switch to light theme" : "Switch to dark theme"} onClick={flip} />;
}
