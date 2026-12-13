import { Button, Panel } from "@opendiag/ui";
import { ThemeToggle } from "../components/ThemeToggle.tsx";
import type { Vehicle } from "./garage.ts";
import { carName } from "./vin.ts";

export function Settings({ cars, onRemove }: { cars: readonly Vehicle[]; onRemove: (id: string) => void }) {
  return (
    <div className="coder-stack">
      <Panel title="Account"><div className="coder-links"><Button href="#account">Sign in or manage your account</Button></div></Panel>
      <Panel title="Your cars">
        {cars.length === 0 && <p>No cars yet.</p>}
        <ul>
          {cars.map((c) => (
            <li className="coder-doc" key={c.id}>
              <div className="coder-doc-text">
                <h2>{carName(c)}</h2>
                <span className="ui-label">{c.code} · {c.vin ?? "VIN not added"}</span>
              </div>
              <Button size="sm" variant="tertiary" icon="trash" onClick={() => onRemove(c.id)}>Remove</Button>
            </li>
          ))}
        </ul>
        <div className="coder-links">
          <Button variant="primary" href="#connect">Connect a car</Button>
          <Button variant="tertiary" href="#add-car">Add without connecting</Button>
          <Button href="#demo">Try the demo</Button>
        </div>
      </Panel>
      <Panel title="Appearance"><ThemeToggle /></Panel>
    </div>
  );
}
