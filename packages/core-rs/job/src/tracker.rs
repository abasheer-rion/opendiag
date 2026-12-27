//! The nine stages of the assisted job (`AssistTracker` in `assist.ts`). Pure: no timers, no car.

use crate::engine::{StepRecord, StepState};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum StageId {
    Identify,
    Preflight,
    Backup,
    Dryrun,
    Arm,
    Canary,
    Write,
    Postflight,
    Report,
}

impl StageId {
    pub fn as_str(self) -> &'static str {
        STAGES[self as usize].key
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StageState {
    Waiting,
    Running,
    Ok,
    Warn,
    Failed,
    Skipped,
}

impl StageState {
    pub fn as_str(self) -> &'static str {
        match self {
            StageState::Waiting => "waiting",
            StageState::Running => "running",
            StageState::Ok => "ok",
            StageState::Warn => "warn",
            StageState::Failed => "failed",
            StageState::Skipped => "skipped",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Review,
    Write,
    Undo,
}

#[derive(Clone, Copy, Debug)]
pub struct StageDef {
    pub id: StageId,
    pub key: &'static str,
    pub n: u8,
    pub title: &'static str,
    pub doing: &'static str,
    /// The parts that must all finish before the stage turns green.
    pub parts: &'static [&'static str],
}

pub const STAGES: [StageDef; 9] = [
    StageDef {
        id: StageId::Identify,
        key: "identify",
        n: 1,
        title: "Connect and identify",
        doing: "Reading the car's number and asking the modules who they are.",
        parts: &["identify", "review:gate", "review:fit", "review:ack", "review:safety"],
    },
    StageDef {
        id: StageId::Preflight,
        key: "preflight",
        n: 2,
        title: "Pre-flight checks",
        doing: "Checking the battery, the ignition, the link and the software versions.",
        parts: &["review:preflight"],
    },
    StageDef {
        id: StageId::Backup,
        key: "backup",
        n: 3,
        title: "Save and double-check the backup",
        doing: "Saving a copy of what the module holds, reading it back, saving it again outside the app, and reading the module once more.",
        parts: &["review:read", "review:backup", "review:context", "copies"],
    },
    StageDef {
        id: StageId::Dryrun,
        key: "dryrun",
        n: 4,
        title: "Dry run on a copy",
        doing: "Working out the exact change and trying it on a pretend module. Nothing goes to the car.",
        parts: &["review:dry-run", "write:gate", "write:fit", "write:ack", "write:safety", "write:preflight", "write:rehearse"],
    },
    StageDef {
        id: StageId::Arm,
        key: "arm",
        n: 5,
        title: "Arm writing, for this job only",
        doing: "Checking the car once more, then switching writing on for this one module for a short time.",
        parts: &["write:inflight", "write:arm"],
    },
    StageDef {
        id: StageId::Canary,
        key: "canary",
        n: 6,
        title: "Canary write",
        doing: "Writing back the value the module already holds, to prove it takes a write and keeps the value.",
        parts: &["canary"],
    },
    StageDef { id: StageId::Write, key: "write", n: 7, title: "Real write", doing: "Writing the change, then reading it back.", parts: &["write:write"] },
    StageDef {
        id: StageId::Postflight,
        key: "postflight",
        n: 8,
        title: "Post-flight checks",
        doing: "Checking the module still answers, the block is valid and no new fault codes appeared.",
        parts: &["write:postflight", "write:verify-value", "final-read"],
    },
    StageDef {
        id: StageId::Report,
        key: "report",
        n: 9,
        title: "Switch writing off and report",
        doing: "Switching writing off, reading the module one last time, and writing down what happened.",
        parts: &["report"],
    },
];

/// Which stage a job step belongs to. The write step is split by the canary event, see [`Tracker::step`].
pub fn stage_of_step(phase: Phase, step_id: &str) -> Option<StageId> {
    match phase {
        Phase::Review => match step_id {
            "gate" | "fit" | "ack" | "safety" => Some(StageId::Identify),
            "preflight" => Some(StageId::Preflight),
            "read" | "backup" | "context" => Some(StageId::Backup),
            "dry-run" => Some(StageId::Dryrun),
            _ => None,
        },
        Phase::Write => match step_id {
            "gate" | "fit" | "ack" | "safety" | "preflight" | "rehearse" => Some(StageId::Dryrun),
            "inflight" | "arm" => Some(StageId::Arm),
            "write" => Some(StageId::Write),
            "postflight" | "verify-value" => Some(StageId::Postflight),
            "report" => Some(StageId::Report),
            _ => None,
        },
        Phase::Undo => None,
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StageView {
    pub id: StageId,
    pub n: u8,
    pub title: &'static str,
    pub doing: &'static str,
    pub state: StageState,
    pub detail: String,
}

/// How the last stage is coloured.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    Ok,
    Warn,
    Failed,
}

#[derive(Clone, Default, Debug)]
struct Live {
    done: Vec<String>,
    running: Vec<String>,
    failed: Option<String>,
    warn: Option<String>,
    skipped: bool,
    stopped: Option<String>,
    detail: String,
}

impl Live {
    fn complete(&self, def: &StageDef) -> bool {
        def.parts.iter().all(|k| self.done.iter().any(|d| d == k))
    }
    /// JavaScript's `!failed`: an empty reason counts as none.
    fn no_reason(&self) -> bool {
        self.failed.as_deref().is_none_or(str::is_empty)
    }
}

fn add(set: &mut Vec<String>, key: &str) {
    if !set.iter().any(|k| k == key) {
        set.push(key.to_string());
    }
}

#[derive(Clone, Default, Debug)]
pub struct Tracker {
    live: [Live; 9],
    pub canary_seen: bool,
    /// The write step started: from here on a change may have reached the module.
    pub write_started: bool,
    /// Write frames the engine journaled as about to be sent. The canary counts.
    pub sent_frames: u64,
    /// A canary-only run: the module is written its own value and the change is never sent.
    pub canary_only: bool,
    busy: Option<StageId>,
}

const CANARY_KEPT: &str = "Wrote back the value the module held. It kept it.";

impl Tracker {
    pub fn new() -> Self {
        Self::default()
    }

    fn at(&mut self, id: StageId) -> &mut Live {
        &mut self.live[id as usize]
    }

    pub fn current(&self) -> Option<StageId> {
        self.busy
    }

    /// A part of a stage finished.
    pub fn part(&mut self, id: StageId, key: &str, detail: Option<&str>) {
        let l = self.at(id);
        l.running.retain(|k| k != key);
        add(&mut l.done, key);
        if let Some(d) = detail.filter(|d| !d.is_empty()) {
            l.detail = d.to_string();
        }
    }

    pub fn begin(&mut self, id: StageId, key: &str) {
        add(&mut self.at(id).running, key);
        self.busy = Some(id);
    }

    /// The stage stopped for a reason. Every stage after it is marked as not run.
    pub fn fail(&mut self, id: StageId, reason: &str) {
        let l = self.at(id);
        l.failed = Some(reason.to_string());
        l.running.clear();
        self.busy = Some(id);
        for (def, o) in STAGES.iter().zip(self.live.iter_mut()) {
            if def.id > id && !o.complete(def) && o.no_reason() {
                o.skipped = true;
            }
        }
    }

    /// A yellow result. The stage still finishes, but it shows a note.
    pub fn warn(&mut self, id: StageId, note: &str) {
        self.at(id).warn = Some(note.to_string());
    }

    pub fn note(&mut self, id: StageId, detail: &str) {
        self.at(id).detail = detail.to_string();
    }

    /// One step of the review job, the write job or the put-back job, as the job engine reports it.
    pub fn step(&mut self, phase: Phase, rec: &StepRecord) {
        if phase == Phase::Undo {
            if rec.state == StepState::Running {
                add(&mut self.at(StageId::Report).running, "undo");
                self.busy = Some(StageId::Report);
            } else {
                self.at(StageId::Report).running.retain(|k| k != "undo");
            }
            return;
        }
        let Some(stage) = stage_of_step(phase, &rec.id) else { return };
        let key = format!("{}:{}", if phase == Phase::Review { "review" } else { "write" }, rec.id);
        if rec.id == "write" && phase == Phase::Write {
            return self.write_step(rec);
        }
        match rec.state {
            StepState::Running => self.begin(stage, &key),
            StepState::Ok => {
                // The first stage keeps its own summary, not the last small check's word.
                let detail = if stage == StageId::Identify { None } else { rec.detail.as_deref() };
                self.part(stage, &key, detail);
                if stage == StageId::Postflight && rec.id == "postflight" {
                    if let Some(d) = rec.detail.as_deref().filter(|d| d.contains("with notes")) {
                        self.warn(StageId::Postflight, d);
                    }
                }
            }
            StepState::Failed => self.fail(stage, rec.detail.as_deref().unwrap_or("This step stopped.")),
            _ => {}
        }
    }

    fn write_step(&mut self, rec: &StepRecord) {
        match rec.state {
            StepState::Running => {
                self.write_started = true;
                let id = if self.canary_seen { StageId::Write } else { StageId::Canary };
                self.begin(id, "write:write");
            }
            StepState::Ok => {
                // A write that finished has done both: the canary and the change.
                self.canary_seen = true;
                self.part(StageId::Canary, "canary", Some(CANARY_KEPT));
                if self.canary_only {
                    self.note(StageId::Write, "Not sent. This run only tests that the module takes a write and keeps its value.");
                } else {
                    self.part(StageId::Write, "write:write", rec.detail.as_deref());
                }
            }
            StepState::Failed => {
                self.write_started = true;
                let id = if self.canary_seen { StageId::Write } else { StageId::Canary };
                self.fail(id, rec.detail.as_deref().unwrap_or("The write stopped."));
            }
            _ => {}
        }
    }

    /// The engine's own journal line.
    pub fn engine(&mut self, ev: &str) {
        // "intent" is journaled and flushed just before each write frame goes out, so it is never later than the frame.
        if ev == "intent" {
            self.sent_frames = self.sent_frames.saturating_add(1);
        }
        if ev == "canary_ok" {
            self.canary_seen = true;
            self.part(StageId::Canary, "canary", Some(CANARY_KEPT));
            if !self.canary_only {
                self.begin(StageId::Write, "write:write");
            }
        }
    }

    /// Everything not yet decided is marked as not run. Called when the job is over.
    pub fn close(&mut self) {
        for (def, l) in STAGES.iter().zip(self.live.iter_mut()) {
            l.running.clear();
            if l.no_reason() && !l.complete(def) {
                l.skipped = true;
            }
        }
        self.busy = None;
    }

    /// Stop was pressed. The stage in progress shows it in yellow; later ones stay "not run".
    pub fn stopped(&mut self, reason: &str) {
        if self.failed_stage().is_some() {
            return;
        }
        let open = |(def, l): &(&StageDef, &Live)| !l.complete(def);
        let at = STAGES
            .iter()
            .zip(self.live.iter())
            .find(|p| open(p) && (!p.1.running.is_empty() || !p.1.done.is_empty()))
            .or_else(|| STAGES.iter().zip(self.live.iter()).find(open))
            .map(|(def, _)| def.id);
        if let Some(id) = at {
            self.at(id).stopped = Some(reason.to_string());
        }
    }

    /// The report is written. Its colour follows how the run ended.
    pub fn reported(&mut self, tone: Tone, detail: &str) {
        let l = self.at(StageId::Report);
        l.running.clear();
        l.skipped = false;
        add(&mut l.done, "report");
        l.detail = detail.to_string();
        l.warn = (tone == Tone::Warn).then(|| detail.to_string());
        l.failed = (tone == Tone::Failed).then(|| detail.to_string());
    }

    /// The first stage that stopped the run, if any.
    pub fn failed_stage(&self) -> Option<StageId> {
        STAGES.iter().zip(self.live.iter()).find(|(def, l)| l.failed.is_some() && def.id != StageId::Report).map(|(def, _)| def.id)
    }

    pub fn views(&self) -> Vec<StageView> {
        STAGES
            .iter()
            .zip(self.live.iter())
            .map(|(def, l)| {
                let state = if l.failed.is_some() {
                    StageState::Failed
                } else if l.stopped.is_some() {
                    StageState::Warn
                } else if l.complete(def) {
                    // An empty note is no note.
                    if l.warn.as_deref().is_some_and(|w| !w.is_empty()) {
                        StageState::Warn
                    } else {
                        StageState::Ok
                    }
                } else if l.skipped {
                    StageState::Skipped
                } else if !l.running.is_empty() || !l.done.is_empty() {
                    StageState::Running
                } else {
                    StageState::Waiting
                };
                let detail = l.failed.as_ref().or(l.stopped.as_ref()).or(l.warn.as_ref()).unwrap_or(&l.detail).clone();
                StageView { id: def.id, n: def.n, title: def.title, doing: def.doing, state, detail }
            })
            .collect()
    }
}
