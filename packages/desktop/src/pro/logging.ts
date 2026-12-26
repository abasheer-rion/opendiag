import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BUILTIN_IDS, BUILTIN_PROFILES, LOG_BUDGET_HZ, LOG_CAP_BYTES, LOG_FOLDER_CAP_BYTES, LOG_LIMITS, LOG_MIN_GAP_MS, LogError, LogWriter, SIM_RECORDINGS, STOP_TEXT, carKeyOf, checkOverrides, checkProfile, durationText, isLogPointer, parseUserProfiles, peekLog,
  planRun, pointerOf, readLog, runLog, runLogChecks, simRecording, toCsv,
} from "../../../core/src/pro/index.ts";
import type { LogHeader, LogProfile, LogRead, LogStorage, Overrides, Quality, Reply, Sample, SchedDeps, SignalDef, StopWhy } from "../../../core/src/pro/index.ts";
import { IpcRejected } from "../contract.ts";
import { REPLAY_BANNER, bannerOf, replayBannerOf } from "../../pro-ui/src/log-rules.ts";
import type { LiveValue, LogExportReply, LogListView, LogLiveView, LogProfilesView, LogReplayView, ProfileRow, RecordingRow, SeriesView, SignalSummary } from "../../pro-ui/src/log-rules.ts";
import { refusedPlace, writeNewFile } from "./history-disk.ts";
import type { FileDialogs } from "./history-session.ts";

/**
 * Sensor logging on the desktop: runs one profile at a time through the guarded read-only link, writes the recording to the logs
 * folder, files a pointer in the car history, and shows recordings back (as replays, clearly labelled).
 *
 * Look only. The one request it can cause is a read of one data identifier, asked for by `deps.ask`, which the session answers with
 * the same single read the data browser uses. There is no way here to name another service. A job, a scan, another read and an armed
 * link all keep this out: the session's own gate (`hold`) refuses to start while any of them holds the car, and holds the car itself
 * while logging so none of them can start.
 */

export interface LogDeps {
  dir: string;
  storage: LogStorage;
  /** The car's VIN, only to make a short hash. Never written. */
  vin(): string;
  isCar(): boolean;
  /** The session's gate. Throws a plain refusal when a job, scan, read or armed link holds the car. Returns the release. */
  hold(): () => void;
  /** One read of one identifier. */
  ask(module: number, did: number): Promise<Reply>;
  /** Why this signal must not be asked on this car, if so. */
  allow(sig: SignalDef): string | undefined;
  /** Something outside wants the car. */
  interrupt(): StopWhy | undefined;
  /** Files a note with a pointer in the car history. */
  record(text: string, pointer: ReturnType<typeof pointerOf>): { ok: boolean; message: string };
  now(): Date;
  clock(): number;
  sleep(ms: number): Promise<void>;
  appVersion(): string;
  files?: FileDialogs | undefined;
  protectedDirs(): string[];
  /** Test only. */
  caps?: { fileBytes?: number; folderBytes?: number };
}

const RING = 400;

interface Run {
  header: LogHeader;
  writer: LogWriter;
  profile: LogProfile;
  startedClock: number;
  stopRequested: boolean;
  values: LiveValue[];
  series: Map<number, [number, number][]>;
  markers: { t: number; text: string }[];
  done?: { stop: StopWhy; why: string; file: string; warnings: string[]; elapsedMs: number; slowedBy: number };
  slowedBy: number;
  promise?: Promise<void>;
  release?: () => void;
}

const FILE_RE = /^log-[\w.-]+\.odlog$/;

export class LogService {
  private readonly d: LogDeps;
  private run: Run | undefined;

  constructor(d: LogDeps) {
    this.d = d;
  }

  get running(): boolean {
    return Boolean(this.run && !this.run.done);
  }

  /** The built-in profiles and the owner's own, with every problem in the owner's file listed. */
  profiles(): LogProfilesView {
    const file = join(this.d.dir, "log-profiles.json");
    let user: ProfileRow[] = [];
    const problems: string[] = [];
    const st = (() => {
      try {
        return lstatSync(file);
      } catch {
        return undefined;
      }
    })();
    if (st) {
      try {
        // A plain file only: a link, a pipe or a device in its place is not read.
        if (!st.isFile()) problems.push("Your profile file is not a plain file, so it was not read.");
        else if (st.size > LOG_LIMITS.maxFileBytes) problems.push(`Your profile file is larger than ${LOG_LIMITS.maxFileBytes / 1024} KB, so it was not read.`);
        else {
          const r = parseUserProfiles(readFileSync(file, "utf8"), BUILTIN_IDS);
          user = r.profiles.map((p) => ({ ...p, builtin: false }));
          problems.push(...r.problems);
        }
      } catch {
        problems.push("Your profile file could not be read.");
      }
    }
    return {
      profiles: [...BUILTIN_PROFILES.map((p) => ({ ...p, builtin: true })), ...user],
      problems,
      file,
      limits: { budgetHz: LOG_BUDGET_HZ, minGapMs: LOG_MIN_GAP_MS, maxHzPerSignal: LOG_LIMITS.maxHzPerSignal, maxSignals: LOG_LIMITS.maxSignals, capMB: Math.round(LOG_CAP_BYTES / 1048576) },
    };
  }

  private folderBytes(): number {
    return this.d.storage.names().reduce((n, f) => n + (this.d.storage.bytes(f) ?? 0), 0);
  }

  async start(a: { profile: string; durationS?: number | null }): Promise<LogLiveView> {
    if (this.running) throw new IpcRejected("Logging is already running. Stop it first.");
    const row = this.profiles().profiles.find((p) => p.id === a.profile);
    if (!row) throw new IpcRejected("start: no such profile");
    // The profile is checked again here, as a fresh copy, whatever loaded it.
    const { builtin: _builtin, ...plainProfile } = row;
    const again = checkProfile(JSON.parse(JSON.stringify(plainProfile)));
    if (!again.ok) throw new IpcRejected(`The profile is not valid: ${again.why}`);
    const profile = again.profile;
    const durationS = a.durationS === undefined ? profile.durationS : a.durationS;
    const release = this.d.hold();
    try {
      const plan = planRun(profile, this.d.allow).plan;
      const header: LogHeader = {
        format: "opendiag.log/1",
        kind: "header",
        session: crypto.randomUUID().replace(/-/g, ""),
        startedUtc: this.d.now().toISOString(),
        car: carKeyOf(this.d.vin()),
        source: this.d.isCar() ? "car" : "practice-car",
        app: this.d.appVersion(),
        profile: { id: profile.id, name: profile.name, version: profile.version, status: profile.status, description: profile.description, car: profile.car },
        signals: profile.signals.map((s, idx) => ({ idx, id: s.id, label: s.label, module: s.module, did: s.did, decode: s.decode, basis: s.basis })),
        plan,
        budget: { budgetHz: LOG_BUDGET_HZ, minGapMs: LOG_MIN_GAP_MS },
        checks: profile.checks,
        triggers: profile.triggers,
        durationS,
      };
      const writer = new LogWriter(this.d.storage, header, { capBytes: this.d.caps?.fileBytes ?? LOG_CAP_BYTES, folderBytes: this.folderBytes(), folderCapBytes: this.d.caps?.folderBytes ?? LOG_FOLDER_CAP_BYTES });
      const run: Run = {
        header,
        writer,
        profile,
        startedClock: this.d.clock(),
        stopRequested: false,
        slowedBy: 1,
        series: new Map(profile.signals.map((_, i) => [i, []])),
        markers: [],
        values: profile.signals.map((s, i) => ({ id: s.id, label: s.label, unit: s.decode.unit, module: s.module, did: s.did, ok: 0, bad: 0, plannedHz: (plan[i] as { plannedHz: number }).plannedHz, achievedHz: 0, ...((plan[i] as { skipped?: string }).skipped ? { skipped: (plan[i] as { skipped: string }).skipped } : {}) })),
        release,
      };
      this.run = run;
      // Whatever goes wrong inside the loop, the run ends with a reason, the car is released and nothing is left unhandled.
      run.promise = this.loop(run, durationS)
        .catch(() => {
          run.done ??= { stop: "disk", why: STOP_TEXT.disk, file: run.writer.name, warnings: ["Logging ended because of an unexpected error."], elapsedMs: Math.round(this.d.clock() - run.startedClock), slowedBy: run.slowedBy };
        })
        .finally(() => run.release?.());
      return this.live();
    } catch (e) {
      release();
      this.run = undefined;
      if (e instanceof LogError) throw new IpcRejected(e.message);
      throw e;
    }
  }

  private async loop(run: Run, durationS: number | null): Promise<void> {
    const d = this.d;
    const sched: SchedDeps = {
      ask: (m, did) => d.ask(m, did),
      clock: () => d.clock(),
      sleep: (ms) => d.sleep(ms),
      interrupt: () => (run.stopRequested ? "stopped" : d.interrupt()),
      allow: (s) => d.allow(s),
      onSample: (s) => this.take(run, s),
      onMarker: (ms, text) => {
        run.markers.push({ t: Math.round(ms / 100) / 10, text });
        run.writer.marker(ms, text);
      },
    };
    let result;
    try {
      result = await runLog(run.profile, sched, { durationS });
    } catch {
      result = { stop: "link" as StopWhy, why: STOP_TEXT.link, elapsedMs: Math.round(d.clock() - run.startedClock), slowedBy: run.slowedBy, plan: run.header.plan, stats: [], requests: 0 };
    }
    const footer = run.writer.finish(result, d.now().toISOString());
    run.slowedBy = result.slowedBy;
    result.stats.forEach((s, i) => {
      const v = run.values[i];
      if (v) {
        v.achievedHz = s.achievedHz;
        if (s.dropped) v.dropped = s.dropped;
      }
    });
    run.done = { stop: result.stop, why: result.why, file: run.writer.name, warnings: footer.warnings, elapsedMs: result.elapsedMs, slowedBy: result.slowedBy };
    const src = run.header.source === "car" ? "real car" : "practice car";
    const text = `Sensor log "${run.profile.name}" ran for ${durationText(result.elapsedMs)} on the ${src}: ${footer.rows} entries. ${result.why}`;
    const ptr = pointerOf(run.writer.name, run.header, footer);
    if (isLogPointer(ptr)) {
      const h = d.record(text, ptr);
      if (!h.ok) run.done.warnings.push(`It is not in the car history: ${h.message}`);
    }
  }

  private take(run: Run, s: Sample): "cap" | "disk" | undefined {
    const r = run.writer.add(s);
    if (r !== "ok") return r;
    const v = run.values[s.sig] as LiveValue;
    v.lastQuality = s.q as Quality;
    if (s.q === "ok" || s.q === "implausible") {
      if (s.v !== undefined) {
        v.last = s.v;
        v.min = v.min === undefined ? s.v : Math.min(v.min, s.v);
        v.max = v.max === undefined ? s.v : Math.max(v.max, s.v);
        if (s.q === "ok") {
          const ring = run.series.get(s.sig) as [number, number][];
          ring.push([Math.round(s.ms / 100) / 10, s.v]);
          if (ring.length > RING) ring.shift();
        }
      }
    } else {
      // Nothing came: the old value is not shown as if it were new.
      delete v.last;
    }
    if (s.q === "ok") v.ok++;
    else v.bad++;
    const secs = Math.max(0.001, s.ms / 1000);
    v.achievedHz = Math.round((v.ok / secs) * 100) / 100;
    return undefined;
  }

  /** Asks the running log to stop at its next request. Sends nothing. */
  stop(): { stopping: boolean } {
    if (!this.run || this.run.done) return { stopping: false };
    this.run.stopRequested = true;
    return { stopping: true };
  }

  /** Waits for a run to end. For the tests and for shutdown. */
  async finished(): Promise<void> {
    await this.run?.promise;
  }

  live(): LogLiveView {
    const r = this.run;
    if (!r) return { kind: "live", banner: bannerOf({ running: false }), running: false, elapsedMs: 0, durationS: null, values: [], series: [], markers: [], warnings: [], bytes: 0, nearCap: false, slowedBy: 1 };
    const running = !r.done;
    const elapsedMs = r.done ? r.done.elapsedMs : Math.round(this.d.clock() - r.startedClock);
    const series: SeriesView[] = r.profile.signals.map((s, i) => ({ id: s.id, label: s.label, unit: s.decode.unit, points: [...((r.series.get(i) ?? []) as [number, number][])] }));
    const warnings = [...(r.done?.warnings ?? [])];
    if (running && r.writer.nearCap) warnings.push(`The recording is close to its size limit of ${Math.round((this.d.caps?.fileBytes ?? LOG_CAP_BYTES) / 1048576)} MB. It will stop there. Nothing is removed.`);
    return {
      kind: "live",
      banner: bannerOf({ source: r.header.source, running }),
      running,
      source: r.header.source,
      profile: { id: r.profile.id, name: r.profile.name, status: r.profile.status },
      elapsedMs,
      durationS: r.header.durationS,
      values: r.values.map((v) => ({ ...v })),
      series,
      markers: [...r.markers],
      warnings,
      bytes: r.writer.bytes,
      nearCap: r.writer.nearCap,
      slowedBy: r.done?.slowedBy ?? r.slowedBy,
      ...(r.done ? { stop: r.done.stop, why: r.done.why, file: r.done.file } : {}),
    };
  }

  /* ------------------------------------------------------------------ recordings */

  list(): LogListView {
    const rows: RecordingRow[] = [];
    const problems: string[] = [];
    const me = carKeyOf(this.d.vin());
    const names = this.d.storage.names();
    for (const name of names.slice(-100).reverse()) {
      const bytes = this.d.storage.bytes(name) ?? 0;
      if (bytes > LOG_CAP_BYTES + 1024 * 1024) {
        problems.push(`${name} is larger than a recording can be, so it is not listed.`);
        continue;
      }
      // One bad file is listed as a problem. It never takes the whole list down.
      const p = (() => {
        try {
          return peekLog(this.d.storage.read(name) ?? "");
        } catch {
          return undefined;
        }
      })();
      if (!p) {
        problems.push(`${name} could not be read as a recording.`);
        continue;
      }
      rows.push({
        file: name,
        startedUtc: p.header.startedUtc,
        profileId: p.header.profile.id,
        profileName: p.header.profile.name,
        profileStatus: p.header.profile.status,
        source: p.header.source,
        state: p.footer ? "complete" : "interrupted",
        durationMs: p.footer?.elapsedMs ?? 0,
        rows: p.footer?.rows ?? 0,
        ...(p.footer ? { stop: p.footer.stop } : {}),
        bytes: p.bytes,
        thisCar: p.header.car === me,
      });
    }
    const folderBytes = this.folderBytes();
    const folderCap = this.d.caps?.folderBytes ?? LOG_FOLDER_CAP_BYTES;
    const sim = SIM_RECORDINGS.map((s) => ({ id: s.id, name: s.name, about: s.about, profile: s.profile, seconds: s.seconds }));
    return {
      recordings: rows,
      simulated: sim,
      folderBytes,
      folderCapBytes: folderCap,
      ...(folderBytes >= folderCap * 0.8 ? { warning: `The recordings folder holds ${Math.round(folderBytes / 1048576)} MB of ${Math.round(folderCap / 1048576)} MB. At the limit new recordings are refused. Nothing is deleted for you: move old recordings out of the logs folder yourself.` } : {}),
      problems,
    };
  }

  private load(a: { file?: string; builtin?: string }): { log: LogRead; builtin: boolean; name: string } {
    if (a.builtin !== undefined) {
      const log = simRecording(a.builtin);
      if (!log) throw new IpcRejected("open: no such built-in recording");
      return { log, builtin: true, name: a.builtin };
    }
    const f = a.file as string;
    if (!FILE_RE.test(f) || f.length > 120 || !this.d.storage.names().includes(f)) throw new IpcRejected("open: no such recording");
    // Size first: a file bigger than a recording can be is never read into memory.
    if ((this.d.storage.bytes(f) ?? 0) > LOG_CAP_BYTES + 1024 * 1024) throw new IpcRejected("That recording is larger than a recording can be.");
    const text = this.d.storage.read(f);
    if (text === undefined) throw new IpcRejected("open: that recording cannot be read");
    const r = readLog(text);
    if (!r.ok) throw new IpcRejected(r.why);
    return { log: r.log, builtin: false, name: f };
  }

  /** Opens a recording for looking at. The reply is a replay: it says so, and it has no way to look like a live car. */
  open(a: { file?: string; builtin?: string }, overrides: Overrides = {}): LogReplayView {
    const { log, builtin, name } = this.load(a);
    const known = new Set(log.header.checks.map((c) => c.id));
    const ov = checkOverrides(overrides, known);
    if (!ov.ok) throw new IpcRejected(`limits: ${ov.why}`);
    return replayView(log, builtin, name, ov.overrides);
  }

  async exportCsv(a: { file?: string; builtin?: string }): Promise<LogExportReply> {
    const { log, name } = this.load(a);
    const pick = this.d.files?.pickSaveCsv;
    if (!pick) throw new IpcRejected("Saving a file is not available here.");
    const target = await pick(`${name.replace(/\.odlog$/, "")}.csv`);
    if (!target) return { ok: false, cancelled: true, message: "Cancelled. Nothing was written." };
    const refusal = refusedPlace(target, this.d.protectedDirs());
    if (refusal) throw new IpcRejected(refusal);
    const csv = toCsv(log);
    writeNewFile(target, Buffer.from(csv, "utf8"));
    return { ok: true, message: `Saved ${log.samples.length} readings as a spreadsheet file. The file says where each reading came from.`, path: target, rows: log.samples.length };
  }
}

const MAX_POINTS = 1500;

/** Keeps the lowest and highest point of each bucket, so a spike never disappears from a chart that was thinned. */
function thin(points: [number, number][]): [number, number][] {
  if (points.length <= MAX_POINTS) return points;
  const per = Math.ceil(points.length / (MAX_POINTS / 2));
  const out: [number, number][] = [];
  for (let i = 0; i < points.length; i += per) {
    const b = points.slice(i, i + per);
    const lo = b.reduce((a, p) => (p[1] < a[1] ? p : a));
    const hi = b.reduce((a, p) => (p[1] > a[1] ? p : a));
    out.push(...(lo[0] <= hi[0] ? [lo, hi] : [hi, lo]));
  }
  return out;
}

export function replayView(log: LogRead, builtin: boolean, name: string, overrides: Overrides): LogReplayView {
  const sigs = log.header.signals;
  const pts: [number, number][][] = sigs.map(() => []);
  const sum = sigs.map(() => ({ count: 0, noAnswer: 0, refused: 0, short: 0, implausible: 0, min: Infinity, max: -Infinity, total: 0, nums: 0 }));
  for (const s of log.samples) {
    const a = sum[s.sig];
    if (!a) continue;
    a.count++;
    if (s.q === "no-answer") a.noAnswer++;
    else if (s.q === "refused") a.refused++;
    else if (s.q === "short") a.short++;
    else if (s.q === "implausible") a.implausible++;
    if (s.v !== undefined && (s.q === "ok" || s.q === "implausible")) {
      a.min = Math.min(a.min, s.v);
      a.max = Math.max(a.max, s.v);
      a.total += s.v;
      a.nums++;
      if (s.q === "ok") (pts[s.sig] as [number, number][]).push([s.ms / 1000, s.v]);
    }
  }
  const stat = new Map((log.footer?.stats ?? []).map((s) => [s.id, s]));
  const signals: SignalSummary[] = sigs.map((s, i) => {
    const a = sum[i] as (typeof sum)[number];
    const st = stat.get(s.id);
    return {
      id: s.id,
      label: s.label,
      unit: s.decode.unit,
      module: s.module,
      did: s.did,
      basis: s.basis,
      count: a.count,
      noAnswer: a.noAnswer,
      refused: a.refused,
      short: a.short,
      implausible: a.implausible,
      ...(a.nums ? { min: a.min, max: a.max, mean: Math.round((a.total / a.nums) * 1000) / 1000 } : {}),
      plannedHz: log.header.plan[i]?.plannedHz ?? 0,
      ...(st ? { achievedHz: st.achievedHz } : {}),
    };
  });
  const last = log.samples[log.samples.length - 1]?.ms ?? 0;
  return {
    kind: "replay",
    banner: builtin ? replayBannerOf("built-in-simulation", true) : replayBannerOf(log.header.source, false),
    origin: log.header.source,
    file: name,
    builtin,
    startedUtc: log.header.startedUtc,
    state: log.state,
    problems: log.problems,
    profile: { id: log.header.profile.id, name: log.header.profile.name, status: log.header.profile.status, description: log.header.profile.description },
    durationMs: log.footer?.elapsedMs ?? last,
    ...(log.footer ? { stop: log.footer.stop, why: log.footer.why } : {}),
    warnings: log.footer?.warnings ?? [],
    signals,
    series: sigs.map((s, i) => ({ id: s.id, label: s.label, unit: s.decode.unit, points: thin(pts[i] as [number, number][]) })),
    markers: log.markers.map((m) => ({ t: Math.round(m.ms / 100) / 10, text: m.text })),
    checks: runLogChecks(log, overrides),
    checkDefs: log.header.checks,
  };
}

export { REPLAY_BANNER };
