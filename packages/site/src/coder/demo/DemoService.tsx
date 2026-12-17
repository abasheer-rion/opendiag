import { Bubble, Button, Icon } from "@opendiag/ui";
import { SERVICE_ITEMS, SIM_KM, serviceState, type ServiceItem } from "../service/service.ts";
import { Term } from "../coding/Term.tsx";
import { usePrefs } from "../settings/prefs.ts";
import { formatDistance } from "../settings/units.ts";


export function DemoService({ car, onReset }: { car: Record<string, number>; onReset: (item: ServiceItem) => void }) {
  const { units } = usePrefs();
  return (
    <div className="coder-stack">
      <p className="ui-label"><Term id="cbs">CBS</Term> on the demo car at {formatDistance(SIM_KM, units)}. Made-up numbers.</p>
      <ul className="coder-list">
        {SERVICE_ITEMS.map((item) => {
          const s = serviceState(item, car, undefined, units);
          return (
            <li className="coder-doc service" key={item.id}>
              <Bubble icon="wrench" size="sm" />
              <div className="coder-doc-text">
                <h2><Term id={item.id}>{item.name}</Term></h2>
                <span className={`coder-state ${s.level}`}>{s.level !== "ok" && <Icon name="alert" size={14} />}{s.text}</span>
              </div>
              <Button icon="refresh" aria-label={`Reset ${item.name} on the demo car`} onClick={() => onReset(item)}>Reset</Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
