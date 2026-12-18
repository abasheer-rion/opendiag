import { useEffect, useState } from "react";
import { Art, Button } from "@opendiag/ui";
import { fetchRecalls, recallModels, type Recall } from "./recalls.ts";

// Asked once per car while the page is open.
const seen = new Map<string, Recall[]>();

export function Recalls({ model, series, year }: { model: string; series: readonly string[]; year: number }) {
  const models = recallModels(model, series);
  const key = `${year} ${models.join("|")}`;
  const [state, setState] = useState<{ key: string; list?: Recall[]; failed?: boolean }>({ key, list: seen.get(key) });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const have = seen.get(key);
    setState({ key, list: have });
    if (have) return;
    let live = true;
    fetchRecalls(models, year).then(
      (list) => {
        seen.set(key, list);
        if (live) setState({ key, list });
      },
      () => live && setState({ key, failed: true }),
    );
    return () => {
      live = false;
    };
    // `key` stands for the models and the year.
  }, [key, attempt]);

  const { list, failed } = state.key === key ? state : { list: undefined, failed: false };
  return (
    <section className="coder-recalls ui-has-art" aria-label="Recalls">
      <Art icon="megaphone" />
      <h2>Recalls{list && list.length > 0 ? ` · ${list.length}` : ""}</h2>
      <p className="ui-label">Pulled from NHTSA automatically, by model and year. Your VIN is never sent. <a href="https://www.nhtsa.gov/recalls" rel="noreferrer" target="_blank">Check your VIN there</a> for an exact answer.</p>
      {failed && <p>Could not reach NHTSA. <Button size="sm" variant="tertiary" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></p>}
      {!failed && !list && <p>Checking…</p>}
      {list?.length === 0 && <p>No recalls on file for {year} {models.join(" or ")}.</p>}
      {list?.map((r) => (
        <details key={r.id}>
          <summary className={r.urgent ? "urgent" : ""}><span>{r.part || "recall"}</span><span className="ui-label">{r.date.slice(0, 4)}</span></summary>
          <p>{r.summary}</p>
          <p className="ui-label">Campaign {r.id}</p>
        </details>
      ))}
    </section>
  );
}
