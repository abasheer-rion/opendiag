import type { ReactNode } from "react";

/** One page section: an id for the nav and a heading. */
export function Block({ id, title, info, narrow, children }: { id: string; title: string; info?: ReactNode; narrow?: boolean; children: ReactNode }) {
  return (
    <section id={id} className="s-sec" aria-labelledby={`${id}-h`}>
      <div className={narrow ? "wrap narrow" : "wrap"}>
        <div className="s-head rv">
          <h2 id={`${id}-h`}>
            {title}
            {info}
          </h2>
        </div>
        {children}
      </div>
    </section>
  );
}
