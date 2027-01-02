// The Link screen (Verbindung): ways in on the left, the profile and timing in the middle, the live link on the right.
// It asks main to connect and shows what the link reports. It never sends a frame itself and never connects by itself.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button, toast } from "@opendiag/ui";
import type { LogEntry, ProApi, Status } from "../bridge.ts";
import {
  BRIDGE_WARNING,
  DEFAULT_GATEWAY,
  DEFAULT_PORT,
  DEFAULT_TESTER,
  NO_LINK,
  TIMING_DEFAULT,
  TIMING_FIELDS,
  WAYS_IN,
  allowedRange,
  bytesWord,
  classifyHost,
  clampTiming,
  fieldState,
  gatewayReason,
  hexByte,
  hexReason,
  histogram,
  hostReason,
  latency,
  linkVerdict,
  parseHexByte,
  parsePortText,
  portReason,
  profileFromText,
  profileProblems,
  profileToText,
  readOnlyReasons,
  sinceWord,
  testerReason,
  verdictIn,
  whyNothing,
} from "./link-rules.ts";
import type { DiscoverReply, Found, LinkInfo, Profile, Timing } from "./link-rules.ts";
import type { Lang } from "./model.ts";

/** Polls the link about twice a second while the screen is open and the window is visible. Look only. */
export function useLinkInfo(api: ProApi, on: boolean): { info: LinkInfo; error: string; at: number } {
  const [info, setInfo] = useState<LinkInfo>(NO_LINK);
  const [error, setError] = useState("");
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const r = await api.linkRead();
        if (!live) return;
        setInfo(r);
        setAt(Date.now());
        setError("");
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : "link unavailable");
      }
      if (live) timer = setTimeout(() => void tick(), document.hidden ? 3000 : 500);
    };
    void tick();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [api, on]);
  return { info, error, at };
}

const TONE: Record<string, string> = { info: "t-info", ok: "t-ok", warn: "t-warn", alert: "t-alert", neutral: "t-neutral" };

const hexText = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");

function Field({ label, children, reason }: { label: string; children: ReactNode; reason?: string }) {
  return (
    <label className="lk-field">
      <span className="lk-k">{label}</span>
      {children}
      <span className={`lk-why${reason ? " t-warn" : ""}`}>{reason ?? ""}</span>
    </label>
  );
}

/** Strip chart: the reply time of every answer in the last 60 seconds, one column per second, the slowest in it. */
function Strip({ entries, now }: { entries: readonly LogEntry[]; now: number }) {
  const cols = 60;
  const max = 250;
  const bins = new Array<number>(cols).fill(0);
  for (const e of entries) {
    if (e.ms === null || e.dir !== "rx") continue;
    const age = Math.floor((now - e.t) / 1000);
    if (age < 0 || age >= cols) continue;
    const i = cols - 1 - age;
    bins[i] = Math.max(bins[i] as number, e.ms);
  }
  const h = 32;
  return (
    <svg className="lk-strip" viewBox={`0 0 ${cols * 4} ${h}`} role="img" aria-label="Reply time, last 60 seconds, slowest per second">
      <line className="lk-strip-base" x1="0" y1={h - 0.5} x2={cols * 4} y2={h - 0.5} />
      {bins.map((v, i) => {
        if (v <= 0) return null;
        const bar = Math.max(2, Math.min(h, Math.round((Math.min(v, max) / max) * h)));
        return <rect key={i} className={v >= 100 ? "lk-bar warn" : "lk-bar"} x={i * 4} y={h - bar} width="3" height={bar} />;
      })}
    </svg>
  );
}

function Live({ info, err, entries, now }: { info: LinkInfo; err: string; entries: readonly LogEntry[]; now: number }) {
  const v = linkVerdict(verdictIn(info));
  const st = info.stats;
  const recent = entries.filter((e) => e.dir === "rx" && e.ms !== null && now - e.t < 60_000).map((e) => e.ms as number);
  const lat = latency(recent);
  const hist = histogram(recent);
  const peak = Math.max(1, ...hist.map((b) => b.n));
  return (
    <section className="lk-col" aria-label="Live link">
      <h2>Link status</h2>
      <p className={`lk-verdict ${TONE[v.tone] ?? ""}`} role="status" aria-live="polite">
        {v.line}
      </p>
      {err && <p className="ex-line t-alert">FAIL  {err}</p>}
      <dl className="ex-kv">
        <div className="ex-kv-row">
          <dt>state</dt>
          <dd>
            {info.state}
            {info.since ? `  ${sinceWord(now - info.since)}` : ""}
          </dd>
        </div>
        <div className="ex-kv-row">
          <dt>peer</dt>
          <dd className="ex-hex">{info.kind === "enet" ? `${info.host}:${info.port}` : info.kind === "sim" ? "simulator" : "-"}</dd>
        </div>
        <div className="ex-kv-row">
          <dt>tester / gw</dt>
          <dd className="ex-hex">{info.kind === "enet" ? `${hexByte(info.tester)} / ${hexByte(info.gateway)}` : "-"}</dd>
        </div>
        <div className="ex-kv-row">
          <dt>write</dt>
          <dd className={info.readOnly.length ? "t-warn" : undefined}>{info.kind === "none" ? "-" : info.readOnly.length ? `RO  ${info.readOnly.join("; ")}` : "not forced read only here"}</dd>
        </div>
        {info.diag.kind !== "none" && (
          <div className="ex-kv-row">
            <dt>last diag</dt>
            <dd className={TONE[linkVerdict(verdictIn(info)).diag.tone] ?? ""}>{linkVerdict(verdictIn(info)).diag.text}</dd>
          </div>
        )}
      </dl>
      {st ? (
        <>
          <h2>counters</h2>
          <dl className="ex-kv ex-kv-2">
            {(
              [
                ["requests", st.requests],
                ["responses", st.responses],
                ["acks", st.acks],
                ["pending", st.pendingFrames],
                ["timeouts", st.timeouts],
                ["retries", st.retries],
                ["drops", st.linkDrops],
                ["reconnects", st.reconnects],
                ["late", st.lateReplies],
                ["stray", st.strayReplies],
                ["alive chk", st.aliveChecks],
                ["gw errors", st.gatewayErrors],
              ] as const
            ).map(([k, n]) => (
              <div key={k} className="ex-kv-row">
                <dt>{k}</dt>
                <dd className={`ex-hex${n > 0 && ["timeouts", "drops", "gw errors", "late", "stray"].includes(k) ? " t-warn" : ""}`}>{n}</dd>
              </div>
            ))}
            <div className="ex-kv-row">
              <dt>tx / rx</dt>
              <dd className="ex-hex">
                {bytesWord(st.txBytes)} / {bytesWord(st.rxBytes)}
              </dd>
            </div>
            <div className="ex-kv-row">
              <dt>gw code</dt>
              <dd className={`ex-hex${st.lastGatewayCode ? " t-alert" : ""}`}>{st.lastGatewayCode ? `${hexByte(st.lastGatewayCode)} ${st.lastGatewayName}` : "-"}</dd>
            </div>
          </dl>
          <h2>reply time, ms</h2>
          <p className="ex-line ex-hex">
            last {st.lastMs.toFixed(1)}  min {st.minMs.toFixed(1)}  mean {st.requests && st.responses ? (st.totalMs / st.responses).toFixed(1) : "0.0"}  max {st.maxMs.toFixed(1)}
          </p>
          <Strip entries={entries} now={now} />
          <p className="ex-dim lk-axis">60 s ago  to  now  taller is slower  amber over 100</p>
          <ul className="lk-hist" aria-label="Reply time spread, last 60 seconds">
            {hist.map((b) => (
              <li key={b.lo}>
                <span className="lk-k">{b.hi === Infinity ? `${b.lo}+` : `<${b.hi}`}</span>
                <span className="lk-hbar" aria-hidden="true">
                  {"█".repeat(Math.round((b.n / peak) * 16))}
                </span>
                <span className="ex-hex">{b.n}</span>
              </li>
            ))}
          </ul>
          {lat.n > 0 && <p className="ex-dim">{lat.n} answers in the last 60 s  mean {lat.mean} ms</p>}
        </>
      ) : (
        info.kind === "sim" && <p className="ex-line ex-dim">The pretend car has no socket, so no counters. The frame log (Ctrl+J) still shows every frame.</p>
      )}
    </section>
  );
}

interface DraftT {
  [k: string]: string;
}

const timingText = (t: Timing): DraftT => Object.fromEntries(TIMING_FIELDS.map((f) => [f.key, f.key === "backoffMs" ? t.backoffMs.join(",") : String(t[f.key as Exclude<keyof Timing, "backoffMs">])]));

function timingOf(tx: DraftT): { t: Timing; bad: Set<string> } {
  const bad = new Set<string>();
  const t: Timing = { ...TIMING_DEFAULT, backoffMs: [...TIMING_DEFAULT.backoffMs] };
  for (const f of TIMING_FIELDS) {
    const raw = (tx[f.key] ?? "").trim();
    if (f.key === "backoffMs") {
      const parts = raw.split(/[ ,]+/).filter(Boolean);
      const nums = parts.map(Number);
      if (!parts.length || nums.some((n) => !Number.isFinite(n))) bad.add(f.key);
      else t.backoffMs = nums;
    } else {
      const n = Number(raw);
      if (!/^\d{1,6}$/.test(raw) || !Number.isFinite(n)) bad.add(f.key);
      else (t as unknown as Record<string, number>)[f.key] = n;
    }
  }
  return { t, bad };
}

const cap = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
/** One way in, in the chosen language: the plain name, the other one after it only when both are asked for. */
const named = (w: { de: string; en: string }, lang: Lang): string => (lang === "orig" ? w.de : lang === "both" && w.de.toLowerCase() !== w.en.toLowerCase() ? `${cap(w.en)}  ${w.de}` : cap(w.en));

export function LinkScreen({ api, status, entries, now, onChanged, lang }: { lang: Lang; api: ProApi; status?: Status; entries: readonly LogEntry[]; now: number; onChanged: () => void }) {
  const { info, error } = useLinkInfo(api, true);
  const [way, setWay] = useState(status?.stage === "car" ? "enet-hsfz" : "sim");
  const [host, setHost] = useState("");
  const [port, setPort] = useState(String(DEFAULT_PORT));
  const [tester, setTester] = useState(hexText(DEFAULT_TESTER));
  const [gateway, setGateway] = useState(hexText(DEFAULT_GATEWAY));
  const [tx, setTx] = useState<DraftT>(() => timingText(TIMING_DEFAULT));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [found, setFound] = useState<DiscoverReply>();
  const [ran, setRan] = useState(false);
  const [refused, setRefused] = useState(false);
  const [exp, setExp] = useState("");
  const hostEl = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let live = true;
    api.profileList().then((p) => live && setProfiles(p), () => undefined);
    return () => {
      live = false;
    };
  }, [api]);

  const { t: timing, bad } = useMemo(() => timingOf(tx), [tx]);
  const testerN = parseHexByte(tester);
  const gatewayN = parseHexByte(gateway);
  const portN = parsePortText(port);
  const w = WAYS_IN.find((x) => x.id === way) ?? (WAYS_IN[0] as (typeof WAYS_IN)[number]);
  const locked = info.locked;
  const problems = useMemo(
    () =>
      testerN === undefined || gatewayN === undefined || portN === undefined
        ? ["a number is not valid"]
        : profileProblems({ name: name.trim() || "x", host: host.trim(), port: portN, tester: testerN, gateway: gatewayN, timing }),
    [testerN, gatewayN, portN, host, timing, name],
  );
  const clampedNow = clampTiming(timing).notes;
  const hostWarn = !host.trim() ? "" : classifyHost(host.trim()) === "loopback" ? "loopback: the simulator or your own agent, not a car" : hostReason(host.trim());
  const roPreview = testerN !== undefined && gatewayN !== undefined && portN !== undefined ? readOnlyReasons({ port: portN, tester: testerN, gateway: gatewayN, timing, handshake: true }) : [];

  const setOne = (key: string, text: string) => setTx((o) => ({ ...o, [key]: text }));
  /** On leaving a field the value is pulled inside its hard range, and the note says what was changed. */
  const settle = (key: string) => {
    const c = clampTiming(timing);
    const n = c.notes.find((x) => x.key === key);
    const f = TIMING_FIELDS.find((x) => x.key === key);
    if (bad.has(key)) {
      setOne(key, timingText(TIMING_DEFAULT)[key] as string);
      setNotes((o) => ({ ...o, [key]: "not a number, back to the default" }));
      return;
    }
    if (n && f) {
      setOne(key, key === "backoffMs" ? (c.value.backoffMs as number[]).join(",") : String(c.value[key as Exclude<keyof Timing, "backoffMs">]));
      setNotes((o) => ({ ...o, [key]: `clamped from ${Array.isArray(n.from) ? n.from.join(",") : n.from} to ${Array.isArray(n.to) ? n.to.join(",") : n.to}` }));
    } else setNotes((o) => ({ ...o, [key]: "" }));
  };

  const connect = useCallback(async () => {
    if (testerN === undefined || gatewayN === undefined || portN === undefined) return;
    setBusy("connect");
    setMsg("");
    setRefused(false);
    try {
      const c = clampTiming(timing).value;
      await api.connect({ adapter: "enet", host: host.trim(), port: portN, tester: testerN, gateway: gatewayN, timing: c });
      setMsg(`connected to ${host.trim()}`);
      onChanged();
    } catch (e) {
      const m = e instanceof Error ? e.message : "connect failed";
      setMsg(m);
      setRefused(/refused|already|slot/i.test(m));
    } finally {
      setBusy("");
    }
  }, [api, host, portN, testerN, gatewayN, timing, onChanged]);

  const simulator = async () => {
    setBusy("sim");
    setMsg("");
    try {
      await api.connect({ adapter: "sim" });
      setMsg("simulator");
      onChanged();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "failed");
    } finally {
      setBusy("");
    }
  };

  const search = async (h?: string) => {
    setBusy("find");
    try {
      const r = await api.findAdapters(h ? { host: h } : {});
      setFound(r);
      setRan(true);
    } catch (e) {
      toast(e instanceof Error ? e.message : "search failed");
    } finally {
      setBusy("");
    }
  };

  const save = async () => {
    if (testerN === undefined || gatewayN === undefined || portN === undefined) return;
    try {
      setProfiles(await api.profileSave({ name: name.trim(), host: host.trim(), port: portN, tester: testerN, gateway: gatewayN, timing: clampTiming(timing).value }));
      setMsg(`saved ${name.trim()}`);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "save failed");
    }
  };
  const load = (p: Profile) => {
    setName(p.name);
    setHost(p.host);
    setPort(String(p.port));
    setTester(hexText(p.tester));
    setGateway(hexText(p.gateway));
    setTx(timingText(p.timing));
    setNotes({});
    setWay("enet-hsfz");
  };
  const drop = async (p: Profile) => {
    try {
      setProfiles(await api.profileDrop({ name: p.name }));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "delete failed");
    }
  };
  const importText = () => {
    const r = profileFromText(exp);
    if (!r.ok) return setMsg(`import: ${r.reason}`);
    load(r.profile);
    setMsg(`loaded ${r.profile.name}, not saved yet`);
  };

  const whys = whyNothing({ interfaces: found?.interfaces ?? [], found: found?.found ?? [], ran, refused });
  const canConnect = w.supported && w.id === "enet-hsfz" && !locked && !busy && problems.length === 0 && host.trim() !== "";
  const ifaces = found?.interfaces ?? [];

  return (
    <div className="lk">
      <section className="lk-col" aria-label="Ways in">
        <h2>How to connect</h2>
        <ul
          className="lk-ways"
          role="radiogroup"
          aria-label="Ways in"
          onKeyDown={(e) => {
            // One tab stop for the list, arrows inside it, as in a radio group. The keys stay here and do not move the tree.
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            e.stopPropagation();
            const i = WAYS_IN.findIndex((x) => x.id === way);
            const next = WAYS_IN[Math.min(WAYS_IN.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)))] as (typeof WAYS_IN)[number];
            setWay(next.id);
            e.currentTarget.querySelector<HTMLButtonElement>(`[data-way="${next.id}"]`)?.focus();
          }}
        >
          {WAYS_IN.map((x) => (
            <li key={x.id}>
              <button type="button" className={`lk-way${x.id === way ? " is-on" : ""}${x.supported ? "" : " is-off"}`} role="radio" aria-checked={x.id === way} data-way={x.id} tabIndex={x.id === way ? 0 : -1} aria-label={`${x.en}${x.supported ? "" : ", not in this build"}`} onClick={() => setWay(x.id)}>
                <span className="lk-n ex-hex">{x.rank}</span>
                <span className="lk-wl">{named(x, lang)}</span>
                <span className="lk-tag">{x.tag}</span>
                <span className={`lk-st${x.supported ? " t-ok" : ""}`}>{x.supported ? "ON" : "--"}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="ex-line">
          {w.en}
          {w.warn.map((t) => (
            <span key={t} className="lk-warn">
              {t}
            </span>
          ))}
        </p>
        <p className="ex-line ex-dim">{w.supported ? w.why : `not in this build: ${w.why}`}</p>
        {w.id === "enet-hsfz" && <p className="ex-line t-warn">{BRIDGE_WARNING}</p>}

        <h2>Find the car on the network</h2>
        <p className="ex-line">
          <Button size="xs" disabled={busy !== "" || locked} onClick={() => void search()}>
            {busy === "find" ? "WAIT  searching" : "search"}
          </Button>{" "}
          <Button size="xs" disabled={busy !== "" || locked || hostReason(host.trim()) !== ""} onClick={() => void search(host.trim())}>
            ask {host.trim() || "typed host"}
          </Button>
        </p>
        {ifaces.length > 0 && (
          <table className="ex-table">
            <thead>
              <tr>
                <th>if</th>
                <th>address</th>
                <th>mask</th>
              </tr>
            </thead>
            <tbody>
              {ifaces.map((i) => (
                <tr key={i.name + i.address}>
                  <td>{i.name}</td>
                  <td className="ex-hex">{i.address}</td>
                  <td className={`ex-hex${i.linkLocal ? " t-ok" : ""}`}>{i.netmask}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {found && found.found.length > 0 && (
          <table className="ex-table">
            <thead>
              <tr>
                <th>host</th>
                <th>src</th>
                <th>diag</th>
                <th>mac</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {found.found.map((f: Found) => (
                <tr key={f.host}>
                  <td className="ex-hex">{f.host}</td>
                  <td>{f.source}</td>
                  <td className="ex-hex">{f.diagAddress === undefined ? "-" : hexByte(f.diagAddress)}</td>
                  <td className="ex-dim">{f.mac}</td>
                  <td>
                    <Button size="xs" onClick={() => { setHost(f.host); setWay("enet-hsfz"); hostEl.current?.focus(); }}>
                      use
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="ex-dim">VIN is never read by a search and never saved.</p>
        <ul className="lk-whys" aria-label="Why nothing">
          {whys.map((x, i) => (
            <li key={i} className={x.code === "OK" ? "t-ok" : x.code === "FAIL" ? "t-alert" : x.code === "WARN" ? "t-warn" : "ex-dim"}>
              <span className="lk-code">{x.code}</span> {x.line}
            </li>
          ))}
        </ul>
      </section>

      <section className="lk-col" aria-label="Profile and timing">
        <h2>Connection details</h2>
        <Field label="host" reason={hostWarn}>
          <input
            ref={hostEl}
            className="lk-in"
            value={host}
            spellCheck={false}
            autoComplete="off"
            inputMode="decimal"
            placeholder="169.254.x.x"
            disabled={locked}
            onChange={(e) => setHost(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canConnect) void connect();
            }}
          />
        </Field>
        <Field label="port" reason={portReason(port)}>
          <input className="lk-in lk-in-s ex-hex" value={port} spellCheck={false} disabled={locked} onChange={(e) => setPort(e.target.value)} />
        </Field>
        <Field label="tester (hex)" reason={hexReason(tester) || (testerN === undefined ? "" : testerReason(testerN))}>
          <input className="lk-in lk-in-s ex-hex" value={tester} spellCheck={false} disabled={locked} onChange={(e) => setTester(e.target.value)} />
        </Field>
        <Field label="gateway (hex)" reason={hexReason(gateway) || (gatewayN === undefined ? "" : gatewayReason(gatewayN))}>
          <input className="lk-in lk-in-s ex-hex" value={gateway} spellCheck={false} disabled={locked} onChange={(e) => setGateway(e.target.value)} />
        </Field>
        <p className="ex-line">
          <Button size="xs" disabled={locked} onClick={() => { setPort(String(DEFAULT_PORT)); setTester(hexText(DEFAULT_TESTER)); setGateway(hexText(DEFAULT_GATEWAY)); setTx(timingText(TIMING_DEFAULT)); setNotes({}); }}>
            ENET defaults
          </Button>
        </p>

        <p className="ex-line">
          <Button size="xs" variant="primary" disabled={!canConnect} onClick={() => void connect()}>
            {busy === "connect" ? "WAIT  connecting" : "connect ENET"}
          </Button>{" "}
          <Button size="xs" disabled={locked || busy !== "" || status?.stage === "simulator"} onClick={() => void simulator()}>
            use simulator
          </Button>
        </p>
        <p className={`ex-line lk-msg${msg && !/^(connected|simulator|saved|loaded)/.test(msg) ? " t-alert" : ""}`} role="status">
          {locked ? "LOCKED  a job or scan is running" : problems.length && host.trim() ? problems[0] : msg}
        </p>
        {!w.supported && <p className="ex-line t-warn">{w.en}: not supported, so connect is off</p>}

        <h2>Timing (advanced){locked ? "  LOCKED, a job or scan is running" : ""}</h2>
        <table className="ex-table lk-timing">
          <thead>
            <tr>
              <th>field</th>
              <th>value</th>
              <th>allowed</th>
            </tr>
          </thead>
          <tbody>
            {TIMING_FIELDS.map((f) => {
              const st = bad.has(f.key) ? "clamped" : fieldState(timing, f.key);
              const range = f.key === "backoffMs" ? f.hard : allowedRange(timing, f.key as Exclude<keyof Timing, "backoffMs">);
              const note = notes[f.key] || (st === "amber" ? "AMBER outside normal" : st === "clamped" ? "CLAMP" : "");
              return (
                <tr key={f.key}>
                  <td title={f.note}>
                    {cap(lang === "orig" ? f.de : f.en)}
                    {lang === "both" && f.de.toLowerCase() !== f.en.toLowerCase() && <i className="ex-dim"> {f.de}</i>}
                    {!f.wired && <span className="ex-dim lk-ref"> not used by the link</span>}
                  </td>
                  <td>
                    <input
                      className={`lk-in lk-in-t ex-hex s-${st}`}
                      aria-label={`${f.en}, ${f.unit === "ms" ? "milliseconds" : f.unit === "n" ? "count" : "list of milliseconds"}`}
                      aria-invalid={st === "clamped"}
                      value={tx[f.key] ?? ""}
                      spellCheck={false}
                      disabled={locked}
                      onChange={(e) => setOne(f.key, e.target.value)}
                      onBlur={() => settle(f.key)}
                    />
                  </td>
                  <td className="ex-dim ex-hex">
                    {range[0]}-{range[1]}
                    {f.unit === "ms" ? " ms" : ""}
                    <span className={st === "amber" ? "t-warn lk-ref" : st === "clamped" ? "t-alert lk-ref" : "lk-ref"}>{note}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {clampedNow.length > 0 && <p className="ex-line t-alert">{clampedNow.length} value{clampedNow.length === 1 ? "" : "s"} outside the allowed range. Connect pulls them in.</p>}
        {roPreview.length > 0 ? <p className="ex-line t-warn">this connection will be read only: {roPreview.join("; ")}</p> : <p className="ex-line ex-dim">default way in: Real car mode can still be offered after the gateway answers. Read only is checked again on every connect.</p>}

        <h2>Saved profiles</h2>
        <Field label="name">
          <input className="lk-in" value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} />
        </Field>
        <p className="ex-line">
          <Button size="xs" disabled={problems.length > 0 || !name.trim() || !host.trim()} onClick={() => void save()}>
            save
          </Button>{" "}
          <Button size="xs" disabled={testerN === undefined || gatewayN === undefined || portN === undefined} onClick={() => setExp(profileToText({ name: name.trim() || "profile", host: host.trim(), port: portN ?? DEFAULT_PORT, tester: testerN ?? DEFAULT_TESTER, gateway: gatewayN ?? DEFAULT_GATEWAY, timing: clampTiming(timing).value }))}>
            export
          </Button>{" "}
          <Button size="xs" disabled={!exp.trim()} onClick={importText}>
            import
          </Button>
        </p>
        {profiles.length === 0 ? (
          <p className="ex-line ex-dim">no saved profiles</p>
        ) : (
          <ul className="lk-profiles">
            {profiles.map((p) => (
              <li key={p.name}>
                <Button size="xs" onClick={() => load(p)}>
                  {p.name}
                </Button>
                <span className="ex-hex ex-dim">
                  {p.host}:{p.port}
                </span>
                <Button size="xs" variant="tertiary" aria-label={`Delete profile ${p.name}`} onClick={() => void drop(p)}>
                  x
                </Button>
              </li>
            ))}
          </ul>
        )}
        <textarea className="lk-exp ex-hex" aria-label="Profile text for export or import" value={exp} spellCheck={false} placeholder="export fills this, paste a profile here to import" onChange={(e) => setExp(e.target.value)} />
      </section>

      <Live info={info} err={error} entries={entries} now={now} />
    </div>
  );
}
