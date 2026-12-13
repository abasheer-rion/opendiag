import { Fragment, useEffect, useState } from "react";
import { Button, Icon } from "@opendiag/ui";
import { FEATURES } from "../data/content.ts";
import { Block } from "./Block.tsx";

const PATH = [["car", "Your car"], ["wifi", "An adapter"], ["gauge", "OpenDiag"]] as const;

export function Features() {
  const [at, setAt] = useState(0);
  const [hover, setHover] = useState(false);
  const [focus, setFocus] = useState(false);
  // Choosing an item or pressing Pause stops it for good. Pause also stops the moving lines.
  const [stopped, setStopped] = useState(false);
  const held = hover || focus || stopped;
  useEffect(() => { document.documentElement.toggleAttribute("data-still", stopped); }, [stopped]);
  // Moves on by itself until someone is pointing at it or tabbing through it.
  useEffect(() => {
    if (held || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setAt((i) => (i + 1) % FEATURES.length), 6000);
    return () => window.clearInterval(timer);
  }, [held]);
  const now = FEATURES[at]!;

  return (
    <Block id="features" title="What it does">
      <ol className="flow rv">
        {PATH.map(([icon, label], i) => (
          <Fragment key={label}>
            {i > 0 && <li className="wire" aria-hidden="true" />}
            <li className="node">
              <span aria-hidden="true"><Icon name={icon} size={24} /></span>
              {label}
            </li>
          </Fragment>
        ))}
      </ol>
      <div className="does rv" onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)}>
        <ul className="does-list">
          {FEATURES.map((f, i) => (
            <li key={f.id}>
              <button type="button" aria-pressed={i === at} onClick={() => { setAt(i); setStopped(true); }}>{f.title}</button>
            </li>
          ))}
        </ul>
        <div className="does-side" aria-live={held ? "polite" : "off"}>
          <p className="does-say" key={now.id}>{now.info}</p>
        </div>
      </div>
      <Button size="sm" variant="tertiary" icon={stopped ? "play" : "stop"} onClick={() => setStopped(!stopped)}>{stopped ? "Play" : "Pause"}</Button>
      <p className="note">Some of these are in the command-line tool only for now.</p>
    </Block>
  );
}
