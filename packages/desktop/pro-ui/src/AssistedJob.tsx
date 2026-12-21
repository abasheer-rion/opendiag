import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, Checkbox, Icon, Input, PageHeader, Panel, toast } from "@opendiag/ui";
import { getAssistBridge } from "./assist-bridge.ts";
import type { AssistApi, AssistView } from "./assist-bridge.ts";
import { END_LOOK, STAGE_LOOK, nowLine, pollMs, startState, stopButton } from "./assist-view.ts";
import { Info } from "./bits.tsx";
import "./assist.css";

/**
 * The assisted job. One button starts it, a plain stepper shows the nine stages, and Stop works the whole time.
 * There is nothing to tick off, pick or loosen along the way: the app does every stage itself, in this order.
 */
export function AssistedJob({ onChanged, onError }: { onChanged: () => void; onError: (e: unknown) => void }) {
  const api: AssistApi = useMemo(() => getAssistBridge(), []);
  const [view, setView] = useState<AssistView>();
  const [value, setValue] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [ack, setAck] = useState(false);
  const [canary, setCanary] = useState(false);
  const [starting, setStarting] = useState(false);
  const [asking, setAsking] = useState(false);
  const live = useRef(false);
  // A second click in the same moment is turned away here, before it can reach the app and show an error next to a good result.
  const sending = useRef(false);

  const look = useCallback(() => api.view().then((v) => (live.current = true, setView(v)), onError), [api, onError]);
  useEffect(() => void look(), [look]);
  useEffect(() => {
    const t = setInterval(() => void look(), pollMs(view));
    return () => clearInterval(t);
  }, [look, view]);
  // The value starts on the mildest option once the list is known.
  useEffect(() => {
    if (value === null && view?.ready.values.length) setValue(view.ready.values.find((x) => x.raw !== 0)?.raw ?? view.ready.values[0]!.raw);
  }, [view, value]);

  const start = async () => {
    if (value === null || sending.current) return;
    sending.current = true;
    setStarting(true);
    const poll = setInterval(() => void look(), 400);
    try {
      setView(await api.start({ value, name: name.trim(), ack, canaryOnly: canary, confirm: true }));
    } catch (e) {
      onError(e);
    } finally {
      clearInterval(poll);
      sending.current = false;
      setStarting(false);
      onChanged();
    }
  };
  const stop = () => api.stop().then((r) => toast(r.message), onError).finally(() => void look());
  const answer = async (choice: "keep" | "put-back") => {
    if (sending.current) return;
    sending.current = true;
    setAsking(true);
    try {
      setView(await api.answer({ choice, confirm: true }));
    } catch (e) {
      onError(e);
    } finally {
      sending.current = false;
      setAsking(false);
      onChanged();
    }
  };

  if (!view) return <p className="pro-muted" role="status">Reading the car</p>;
  const running = view.active || starting;
  const stopB = stopButton(view.active ? view : { active: starting, stop: view.stop });
  const go = startState(view, { name, ack, value });
  const r = view.report;

  return (
    <div className="pro-stack as-top">
      <PageHeader
        title="Assisted job"
        description={view.ready.feature ? `${view.ready.feature.name}. The app does every step by itself and stops if anything is unexpected.` : "The app does every step by itself."}
        actions={
          <Info title="What the assisted job does">
            <p>You press one button. The app connects, checks the car, saves a copy of what the module holds twice, rehearses the change on a pretend module, switches writing on for this one change, writes the value the module already holds as a test, then writes the change and reads it back.</p>
            <p>Afterwards it checks the module again, reads it one last time, switches writing off and tells you what the car holds. If anything is unexpected it stops, puts the saved copy back and tells you in plain words.</p>
            <p>No step can be skipped and nothing can be loosened. Stop works the whole time. A saved copy that is already going back finishes first, because stopping half way would leave the module in between.</p>
            <p>No real car has been tried yet. Every limit is a first guess.</p>
          </Info>
        }
      />

      {!running && (
        <Panel title="Start" icon="sliders">
          <div className="as-form">
            {view.ready.feature && (
              <p className="pro-text">
                {view.ready.feature.module}. Now: <strong>{view.ready.current || "unknown"}</strong>.
              </p>
            )}
            <fieldset className="as-values" aria-label="How bright">
              <legend className="pro-muted">How bright the daytime lights are at night</legend>
              {view.ready.values.filter((x) => x.label !== view.ready.current).map((x) => (
                <label key={x.raw} className="as-value">
                  <input type="radio" name="level" checked={value === x.raw} onChange={() => setValue(x.raw)} />
                  <span>{x.label}</span>
                </label>
              ))}
            </fieldset>
            <Input label="Your name, saved with the job" value={name} onChange={setName} />
            {view.ready.needsAck && <Checkbox checked={ack} onChange={setAck} label={view.ready.ackText} />}
            <Checkbox checked={canary} onChange={setCanary} label="Only test the write path: write the module's own value back and change nothing" />
            <div className="as-actions">
              <Button variant="primary" icon="play" loading={starting} disabled={go.disabled} onClick={() => void start()}>{canary ? "Start the canary test" : "Start the assisted job"}</Button>
              {go.disabled && <span className="pro-muted" role="status">{go.why}</span>}
            </div>
          </div>
        </Panel>
      )}

      {(running || r || view.finished) && (
        <Panel
          title="Progress"
          icon="refresh"
          actions={
            running ? (
              <Button variant="danger" className="as-stop" icon="stop" disabled={stopB.disabled} onClick={() => void stop()}>{stopB.label}</Button>
            ) : undefined
          }
        >
          <ol className="as-stepper" aria-label="Stages">
            {view.stages.map((s) => {
              const l = STAGE_LOOK[s.state];
              return (
                <li key={s.id} className={`as-stage ${l.tone} ${view.current === s.id ? "now" : ""}`.trim()} aria-current={view.current === s.id ? "step" : undefined}>
                  <span className="as-tile" aria-hidden>{s.n}</span>
                  <div>
                    <div className="as-stage-title">{s.title}</div>
                    <div className="as-stage-detail">{s.state === "running" ? s.doing : (s.detail || (s.state === "waiting" ? s.doing : ""))}</div>
                  </div>
                  <span className="as-stage-word"><span className={s.state === "running" ? "as-spin" : undefined}><Icon name={l.icon} size={14} /></span>{l.word}</span>
                </li>
              );
            })}
          </ol>
          {running && <p className="as-now" role="status">{nowLine(view)}</p>}
          {running && <p className="pro-muted">{stopB.note}</p>}
        </Panel>
      )}

      {r && !running && (
        <section className={`as-report ${END_LOOK[r.end].tone === "neutral" ? "" : END_LOOK[r.end].tone}`.trim()} aria-label="Report">
          <div className="pro-row">
            <Badge tone={END_LOOK[r.end].tone === "ok" ? "accent" : END_LOOK[r.end].tone === "alert" ? "alert" : "warn"}>{END_LOOK[r.end].word}</Badge>
            <h2 className="pro-grow">{r.headline}</h2>
          </div>
          <ul>{r.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          <p className="pro-muted">
            {r.verified ? "Checked by reading the module again after the job." : "Not confirmed by a fresh read of the module."} {r.wroteToCar ? "A write was sent to the module." : "Nothing was written to the module."}
          </p>
          {r.question && (
            <div className="as-actions">
              <Button variant="secondary" loading={asking} onClick={() => void answer("keep")}>{r.question.keep}</Button>
              <Button variant="danger" icon="refresh" loading={asking} onClick={() => void answer("put-back")}>{r.question.putBack}</Button>
            </div>
          )}
          {!r.question && r.canPutBack && (
            <div className="as-actions">
              <Button variant="secondary" icon="refresh" loading={asking} onClick={() => void answer("put-back")}>Restore the saved copy</Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
