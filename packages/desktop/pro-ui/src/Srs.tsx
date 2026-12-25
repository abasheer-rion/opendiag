// The airbag (SRS) fault investigator. Look only: it reads the airbag module and explains it. It has no clear, no write and no
// test of any output, and nothing on this page can be used to make a fault go away. The owner ticks the physical checks as they do
// them (kept on this computer, per car), and reads again after a repair to see a before and after.
import { useCallback, useEffect, useMemo, useState } from "react";
import { Animate, Badge, Button, Checkbox, EmptyState, Icon, KeyValues, PageHeader, Panel, Segmented, Status, staggerDelay, toast } from "@opendiag/ui";
import type { SrsCode, SrsHistoryItem, SrsLamp, SrsReply } from "../../../core/src/pro/index.ts";
import { SRS_WHO_WORD, srsReportText } from "../../../core/src/pro/srs.ts";
import type { ProApi } from "./bridge.ts";
import { Info } from "./bits.tsx";
import { CHANGE_WORD, EVIDENCE_WORD, STEPS, URGENCY_WORD, changeTone, loadChecklist, reportFileName, saveChecklist, urgencyTone, verdictTone, whenWord, withTick } from "./srs-rules.ts";
import type { StepId } from "./srs-rules.ts";

type Fail = (e: unknown) => void;
const store = (): Storage | undefined => (typeof localStorage === "undefined" ? undefined : localStorage);

function Stepper({ step, onStep, reached }: { step: StepId; onStep: (s: StepId) => void; reached: ReadonlySet<StepId> }) {
  return (
    <ol className="srs-steps" aria-label="Steps">
      {STEPS.map((s, i) => {
        const on = s.id === step;
        const can = reached.has(s.id);
        const past = i < STEPS.findIndex((x) => x.id === step);
        return (
          <li key={s.id}>
            <button type="button" className={`srs-step${on ? " on" : ""}${past ? " done" : ""}`} aria-current={on ? "step" : undefined} disabled={!can} onClick={() => onStep(s.id)}>
              <span className="srs-step-n" aria-hidden>{past ? <Icon name="check" size={12} /> : i + 1}</span>
              <span className="srs-step-t">{s.label}</span>
              <span className="srs-step-h">{s.hint}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function Bits({ c }: { c: SrsCode }) {
  return (
    <div className="srs-bits" role="list" aria-label={`Status bits of ${c.spaced}`}>
      {[...c.bits].reverse().map((b) => (
        <span key={b.bit} role="listitem" className={`srs-bit${b.set ? " set" : ""}${b.set && b.bit === 7 ? " lamp" : ""}`} title={`bit ${b.bit}: ${b.plain}`}>
          <b>{b.set ? "1" : "0"}</b>
          <i>{b.bit}</i>
        </span>
      ))}
    </div>
  );
}

function CodeCard({ c, i }: { c: SrsCode; i: number }) {
  const known = c.classification.known;
  return (
    <Animate delay={staggerDelay(i)}>
      <article className={`srs-code ${urgencyTone(c.urgency)}`} aria-label={`Airbag code ${c.spaced}`}>
        <header className="srs-code-head">
          <span className="srs-code-n">{c.spaced}</span>
          <span className="pro-badges">
            <Status value={c.stateWord} tone={c.state === "active" ? "alert" : "warn"} />
            {c.lampRequested && <Badge tone="alert" icon="alert">Light requested</Badge>}
          </span>
        </header>
        <p className="srs-code-title">{known ? c.classification.title : "Unknown code. Raw bytes only."}</p>
        <p className="srs-tags">
          <Badge tone="neutral">{known ? EVIDENCE_WORD[c.classification.confidence] : EVIDENCE_WORD.unknown}</Badge>
          <span className="pro-muted">{c.classification.basis}</span>
        </p>
        <p className="srs-meaning">{c.meaning}</p>
        <Bits c={c} />
        <p className="pro-muted"><span className="pro-mono">status {c.statusHex}</span>. Set: {c.bits.filter((b) => b.set).map((b) => b.plain.toLowerCase()).join("; ") || "nothing"}.</p>
        {c.causes.length > 0 ? (
          <div>
            <h3 className="srs-h3">Usual causes, in the order public sources and garages give them</h3>
            <p className="pro-muted">This is not a measured likelihood. Each cause says where it comes from.</p>
            <ol className="srs-causes">
              {c.causes.map((x) => (
                <li key={x.text}>
                  <span>{x.text}</span>
                  <Badge tone="neutral">{EVIDENCE_WORD[x.evidence]}</Badge>
                </li>
              ))}
            </ol>
          </div>
        ) : (
          <p className="pro-muted">No cause is listed, because we do not know this code and will not guess.</p>
        )}
        <details className="srs-records">
          <summary>The module's own records</summary>
          <p className="pro-mono">Snapshot: {c.snapshot.present ? c.snapshot.hex : "none"}</p>
          <p className="pro-muted">{c.snapshot.note}</p>
          <p className="pro-mono">Extended: {c.extended.present ? c.extended.hex : "none"}</p>
          <p className="pro-muted">{c.extended.note}</p>
        </details>
      </article>
    </Animate>
  );
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function Srs({ api, onError }: { api: ProApi; onError: Fail }) {
  const [step, setStep] = useState<StepId>("read");
  const [lamp, setLamp] = useState<SrsLamp>("unknown");
  const [save, setSave] = useState(true);
  const [busy, setBusy] = useState(false);
  const [first, setFirst] = useState<SrsReply>();
  const [now, setNow] = useState<SrsReply>();
  const [history, setHistory] = useState<SrsHistoryItem[]>([]);
  const [baseline, setBaseline] = useState<string>("");
  const [ticked, setTicked] = useState<string[]>([]);

  const vin = now?.vin ?? first?.vin ?? "";
  const loadHistory = useCallback(async () => {
    try {
      const h = await api.srsHistory();
      setHistory(h);
      return h;
    } catch (e) {
      onError(e);
      return [];
    }
  }, [api, onError]);
  useEffect(() => void loadHistory(), [loadHistory]);
  useEffect(() => setTicked(loadChecklist(store(), vin)), [vin]);

  const good = history.filter((h) => h.ok);
  // Before and after: the baseline is the read the owner picks. Left alone it is the newest saved read made before the repair.
  const baseId = baseline && good.some((h) => h.id === baseline) ? baseline : ([...good].reverse().find((h) => h.label === "before repair") ?? good[0])?.id ?? "";

  const read = async (label: "first read" | "before repair" | "after repair" | "re-check", compare: boolean) => {
    setBusy(true);
    try {
      const r = await api.srsRead({ label, save, lamp, ...(compare && baseId ? { compareTo: baseId } : {}) });
      setNow(r);
      if (!first) setFirst(r);
      if (r.saveError) toast(r.saveError);
      else if (r.saved) toast("Saved with the time of the read.");
      await loadHistory();
      setStep(compare ? "retest" : "understand");
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  const reached = useMemo(() => new Set<StepId>(now ? ["read", "understand", "check", "retest"] : ["read"]), [now]);
  const inv = now?.investigation;
  const tick = (id: string, on: boolean) => {
    const next = withTick(ticked, id, on);
    setTicked(next);
    saveChecklist(store(), vin, next);
  };
  const report = inv ? srsReportText(inv, { vin, takenAt: now?.takenAt ?? "", label: now?.saved?.label ?? "", diff: now?.diff, done: ticked }) : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report);
      toast("Report copied.");
    } catch {
      toast("Could not copy. Use Save as file.");
    }
  };

  return (
    <div className="pro-stack">
      <PageHeader
        title="Airbag (SRS)"
        description="Find out what the airbag light means, how serious it is, and what to check. Read only."
        actions={
          <>
            <Button variant="tertiary" icon="chevronLeft" href="#/faults">All faults</Button>
            <Info title="What this page does">
              <p>It reads the airbag module and explains what it finds. It never clears a code, never changes anything and never tests an airbag.</p>
              <p>An airbag code is never hidden here, and there is no way to make one go away. If the light is on, the airbag may not fire.</p>
              <p>What we know comes from public service bulletins and general knowledge. Each claim says which. A code we do not know stays unknown.</p>
            </Info>
          </>
        }
      />
      <Stepper step={step} onStep={setStep} reached={reached} />

      {step === "read" && (
        <Panel title="Read the airbag module" icon="shield">
          <div className="pro-stack">
            <div className="pro-text">
              <p>This asks the airbag module for its stored codes, the two extra records of each code, and its part and software numbers. It asks nothing else.</p>
              <p>Keep the ignition on with the engine off.</p>
            </div>
            <div className="pro-row">
              <span className="pro-muted">Is the airbag light on in the car now?</span>
              <Segmented size="sm" label="Airbag light" value={lamp} onChange={setLamp} options={[["unknown", "Not sure"], ["on", "On"], ["off", "Off"]]} />
            </div>
            <div className="pro-row">
              <Checkbox checked={save} onChange={setSave} label="Save this read with its time, so it can be compared later" />
            </div>
            <div className="pro-row">
              <Button variant="primary" icon="shield" loading={busy} onClick={() => void read(good.length === 0 ? "first read" : "re-check", false)}>{good.length === 0 ? "Read the airbag module" : "Read again"}</Button>
              {good.length > 0 && <span className="pro-muted">{good.length} saved read{good.length === 1 ? "" : "s"} for this car</span>}
            </div>
          </div>
        </Panel>
      )}

      {step === "understand" && inv && (
        <>
          <Animate>
            <section className={`srs-verdict ${urgencyTone(inv.urgency)}`} aria-live="polite">
              <div className="pro-row">
                <Status value={URGENCY_WORD[inv.urgency]} tone={urgencyTone(inv.urgency)} />
                <span className="pro-muted">Read {whenWord(now?.takenAt ?? "")}</span>
              </div>
              <h2 className="srs-headline">{inv.headline}</h2>
              <p className="srs-now"><Icon name={inv.urgency === "green" ? "checkCircle" : "alert"} size={16} />{inv.airbagNow}</p>
              {inv.crashReasons.map((r) => <p key={r} className="pro-note warn"><Icon name="alert" size={16} />{r}</p>)}
              <KeyValues cols={3} items={[["Codes", String(inv.codes.length)], ["Who should do the work", SRS_WHO_WORD[inv.who]], ["Airbag light", inv.lamp === "unknown" ? "Not stated" : inv.lamp === "on" ? "On" : "Off"]]} />
            </section>
          </Animate>
          {!inv.answered && <EmptyState title="No answer from the airbag module" icon="alert">Check the cable, the ignition and the battery, then read again. No answer is not the same as no fault.</EmptyState>}
          {inv.answered && inv.codes.length === 0 && <EmptyState title="No airbag codes stored" icon="checkCircle">An empty list is not proof that everything is fine. If the airbag light is on in the car, treat the airbag as not working.</EmptyState>}
          {inv.codes.map((c, i) => <CodeCard key={`${c.raw}${i}`} c={c} i={i} />)}
          {inv.others.length > 0 && (
            <Panel title="Other control units" icon="module">
              <p className="pro-muted">
                {inv.others.filter((o) => o.count > 0).length} of {inv.others.length} have codes at the same time, {inv.others.filter((o) => !o.answered).length} did not answer. Codes in the engine, body or gateway modules can point at a power or network cause.
              </p>
            </Panel>
          )}
          {inv.identity.length > 0 && <Panel title="The module" icon="chip"><KeyValues cols={2} items={inv.identity.map((x) => [x.name, <span key={x.name} className="pro-mono">{x.text || x.hex}</span>] as const)} /></Panel>}
          <div className="pro-row">
            <Button variant="primary" icon="arrowRight" onClick={() => setStep("check")}>What to check</Button>
            <Button variant="secondary" icon="copy" onClick={() => void copy()}>Copy report</Button>
            <Button variant="secondary" icon="download" onClick={() => download(reportFileName(vin, now?.takenAt ?? ""), report)}>Save as file</Button>
          </div>
        </>
      )}

      {step === "check" && inv && (
        <>
          <section className="srs-danger" aria-label="Dangers">
            <h2 className="srs-h2"><Icon name="alert" size={16} />Before you touch anything</h2>
            <ul>
              {inv.dangers.map((d) => <li key={d.text}>{d.text}</li>)}
            </ul>
          </section>
          <Panel title={`What to check, in order (${inv.checks.filter((c) => ticked.includes(c.id)).length} of ${inv.checks.length} done)`} icon="list">
            <ol className="srs-checks">
              {inv.checks.map((c) => (
                <li key={c.id} className={ticked.includes(c.id) ? "done" : ""}>
                  <Checkbox checked={ticked.includes(c.id)} onChange={(v) => tick(c.id, v)} label={<strong>{c.title}</strong>} />
                  <p className="srs-check-d">{c.detail}</p>
                  {c.danger && <p className="pro-note warn"><Icon name="alert" size={16} />{c.danger}</p>}
                  <p className="srs-tags">
                    <Badge tone="neutral">{SRS_WHO_WORD[c.who]}</Badge>
                    <Badge tone="neutral">{EVIDENCE_WORD[c.evidence]}</Badge>
                  </p>
                </li>
              ))}
            </ol>
            <p className="pro-muted">Your ticks are kept on this computer, for this car only.</p>
          </Panel>
          <div className="pro-row">
            <Button variant="primary" icon="arrowRight" onClick={() => setStep("retest")}>I have done the repair, read again</Button>
            <Button variant="secondary" icon="copy" onClick={() => void copy()}>Copy report</Button>
            <Button variant="secondary" icon="download" onClick={() => download(reportFileName(vin, now?.takenAt ?? ""), report)}>Save as file</Button>
          </div>
        </>
      )}

      {step === "retest" && (
        <>
          <Panel title="Read again after the repair" icon="refresh">
            <div className="pro-stack">
              <div className="pro-text">
                <p>This reads the airbag module again and compares it with an earlier saved read. It does not clear anything. Drive a few ignition cycles before you trust a good result.</p>
              </div>
              {good.length === 0 ? (
                <p className="pro-note warn"><Icon name="alert" size={16} />There is no saved read to compare with. Read and save first.</p>
              ) : (
                <div className="pro-row">
                  <label className="pro-muted" htmlFor="srs-base">Compare with</label>
                  <select id="srs-base" className="srs-select" value={baseId} onChange={(e) => setBaseline(e.target.value)}>
                    {good.map((h) => <option key={h.id} value={h.id}>{h.label}, {whenWord(h.takenAt)}, {h.codeCount ?? 0} code{h.codeCount === 1 ? "" : "s"}</option>)}
                  </select>
                </div>
              )}
              <div className="pro-row">
                <span className="pro-muted">Airbag light now</span>
                <Segmented size="sm" label="Airbag light" value={lamp} onChange={setLamp} options={[["unknown", "Not sure"], ["on", "On"], ["off", "Off"]]} />
                <Checkbox checked={save} onChange={setSave} label="Save this read" />
              </div>
              <div className="pro-row">
                <Button variant="primary" icon="refresh" loading={busy} disabled={good.length === 0} onClick={() => void read("after repair", true)}>Check again</Button>
              </div>
            </div>
          </Panel>
          {now?.diff && (
            <>
              <Animate>
                <section className={`srs-verdict ${now.diff.warned ? "alert" : verdictTone(now.diff.verdict)}`} aria-live="polite">
                  <div className="pro-row">
                    <Status value={now.diff.headline} tone={now.diff.warned ? "alert" : verdictTone(now.diff.verdict)} />
                    {now.against && <span className="pro-muted">Compared with the {now.against.label} of {whenWord(now.against.takenAt)}</span>}
                  </div>
                  <KeyValues cols={3} items={[["Codes before", String(now.diff.countBefore)], ["Codes now", String(now.diff.countAfter)], ["Airbag light", now.diff.lampStillRequested ? "Still requested" : "Not requested"]]} />
                  <div className="srs-diff">
                    {now.diff.codes.length === 0 && <p className="pro-muted">There were no codes before and there are none now.</p>}
                    {now.diff.codes.map((d) => (
                      <div key={d.raw} className="srs-diff-row">
                        <span className="srs-code-n">{d.raw.match(/../g)?.join(" ")}</span>
                        <span>{d.line}</span>
                        <Status value={CHANGE_WORD[d.change]} tone={changeTone(d.change)} />
                      </div>
                    ))}
                  </div>
                  <ul className="srs-honest">{now.diff.honest.map((h) => <li key={h}>{h}</li>)}</ul>
                </section>
              </Animate>
              {now.diff.clearRoute ? (
                <Panel title="If a code stays stored after the repair" icon="info">
                  <ul className="srs-honest">{now.diff.clearRoute.map((l) => <li key={l}>{l}</li>)}</ul>
                </Panel>
              ) : (
                <Panel title="Before anyone clears anything" icon="info">
                  <p>The cause comes first. A clear removes the record of a fault, not the fault. While the module still asks for the airbag light, or shows signs of a crash or of codes failing now, treat the airbag as not working and find the cause.</p>
                </Panel>
              )}
            </>
          )}
          {now && !now.diff && <p className="pro-muted">The newest read is shown in Understand. Pick a saved read and press Check again to see a before and after.</p>}
          {history.length > 0 && (
            <Panel title="Saved reads" icon="backup" flush>
              <ul className="srs-history">
                {[...history].reverse().map((h) => (
                  <li key={h.id}>
                    <span>{h.label}</span>
                    <span className="pro-muted">{h.ok ? whenWord(h.takenAt) : "damaged file"}</span>
                    <span>{h.ok ? `${h.codeCount ?? 0} code${h.codeCount === 1 ? "" : "s"}` : h.problem}</span>
                    {h.urgency && <Status value={URGENCY_WORD[h.urgency]} tone={urgencyTone(h.urgency)} />}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {inv && (
            <div className="pro-row">
              <Button variant="secondary" icon="copy" onClick={() => void copy()}>Copy report</Button>
              <Button variant="secondary" icon="download" onClick={() => download(reportFileName(vin, now?.takenAt ?? ""), report)}>Save as file</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
