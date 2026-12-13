import type { ReactNode } from "react";
import { Explain, Icon } from "@opendiag/ui";
import { feature } from "./catalogue.ts";
import { describe, explain } from "./glossary.ts";
import { serviceItem } from "../service/service.ts";

export function Legal({ text }: { text: string }) {
  return <p className="coder-legal"><Icon name="alert" size={14} /><span>{text}</span></p>;
}

/** A word with its hover card. */
export function Term({ id, children, className, label, state }: { id: string; children: ReactNode; className?: string; label?: string; state?: string }) {
  const e = explain(id);
  if (!e) return <>{children}</>;
  return (
    <Explain
      className={className}
      label={label}
      description={state ? `${state}. ${describe(id)}` : describe(id)}
      card={
        <>
          <p className="coder-card-title">{e.title}</p>
          {state && <p><strong>{state}</strong></p>}
          <p>{e.text}</p>
          {e.rows.map(([k, v]) => <p key={k}><span className="coder-card-key">{k}:</span> {v}</p>)}
          {e.legal && <Legal text={e.legal} />}
          {(feature(id) || serviceItem(id)) && <p className="coder-card-key">Not tried on a real car.</p>}
        </>
      }
    >
      {children}
    </Explain>
  );
}
