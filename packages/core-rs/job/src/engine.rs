//! The job engine of `jobs.ts`, as a state machine. [`JobRunner::start`] and [`JobRunner::resume`] return a [`Step`]; a
//! [`Step::Call`] is one thing the host does, in this order and no other, and answers with a [`Reply`].

use opendiag_link::js::num_to_string;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Check,
    Read,
    Backup,
    Write,
    Verify,
    Report,
}

impl Kind {
    pub fn as_str(self) -> &'static str {
        match self {
            Kind::Check => "check",
            Kind::Read => "read",
            Kind::Backup => "backup",
            Kind::Write => "write",
            Kind::Verify => "verify",
            Kind::Report => "report",
        }
    }
}

#[derive(Clone, Debug)]
pub struct StepSpec {
    pub id: String,
    pub label: String,
    pub kind: Kind,
    /// The step has an `undo`. Only write steps have one.
    pub has_undo: bool,
}

#[derive(Clone, Debug)]
pub struct JobSpec {
    pub id: String,
    pub title: String,
    pub steps: Vec<StepSpec>,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Options {
    pub step_timeout_ms: Option<f64>,
    pub finish_once_writing: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StepState {
    Waiting,
    Running,
    Ok,
    Failed,
    Skipped,
    Undone,
    UndoFailed,
}

impl StepState {
    pub fn as_str(self) -> &'static str {
        match self {
            StepState::Waiting => "waiting",
            StepState::Running => "running",
            StepState::Ok => "ok",
            StepState::Failed => "failed",
            StepState::Skipped => "skipped",
            StepState::Undone => "undone",
            StepState::UndoFailed => "undo-failed",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct StepRecord {
    pub id: String,
    pub label: String,
    pub kind: Kind,
    pub state: StepState,
    pub detail: Option<String>,
    pub ms: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum JobState {
    Done,
    Aborted,
    RolledBack,
    RollbackFailed,
    Changed,
}

impl JobState {
    pub fn as_str(self) -> &'static str {
        match self {
            JobState::Done => "done",
            JobState::Aborted => "aborted",
            JobState::RolledBack => "rolled-back",
            JobState::RollbackFailed => "rollback-failed",
            JobState::Changed => "changed",
        }
    }
}

/// What the report needs of a checklist result (`checklist.ts`).
#[derive(Clone, Debug)]
pub struct CheckResult {
    pub offer_rollback: bool,
    pub reason: String,
}

#[derive(Clone, Debug)]
pub struct Checklist {
    pub phase: String,
    pub blocked: bool,
    pub offer_rollback: bool,
    pub results: Vec<CheckResult>,
}

#[derive(Clone, Debug)]
pub struct JobReport {
    pub job_id: String,
    pub title: String,
    pub state: JobState,
    pub reason: Option<String>,
    pub steps: Vec<StepRecord>,
    /// Set by the code that built the job, never by the engine.
    pub checklist: Vec<Checklist>,
    pub cancelled: bool,
    pub cancel_ignored: bool,
}

/// What a stopped job tells the owner. Built from how it ended, so it never claims more than happened.
pub fn cancel_reason(state: JobState, steps: &[StepRecord]) -> String {
    match state {
        JobState::Aborted => "Stopped by you. Nothing was written to the car.".into(),
        JobState::RolledBack => "Stopped by you after the change was written. The saved copy was put back and checked.".into(),
        JobState::RollbackFailed => "Stopped by you after the change was written, but the saved copy did not go back. The car may hold the new value. Do not drive or code. Check the car and use the saved copy.".into(),
        JobState::Changed => {
            let sent: Vec<String> = steps
                .iter()
                .filter(|s| s.kind == Kind::Write && matches!(s.state, StepState::Ok | StepState::Failed))
                .map(|s| s.label.to_lowercase())
                .collect();
            let joined = sent.join(", ");
            let what = if joined.is_empty() { "a change" } else { &joined };
            format!("Stopped by you. What was already sent ({what}) stays on the car and cannot be put back by this job. The saved copy is in the vault.")
        }
        JobState::Done => "Finished and checked.".into(),
    }
}

/// A journal line. The host flushes it before answering; a throw means the step it announces is not run.
#[derive(Clone, Debug, PartialEq)]
pub enum Journal {
    JobStart { title: String },
    CancelHonoured { before_step: String, wrote: bool },
    StepStart { step: String, kind: Kind },
    StepOk { step: String },
    StepFailed { step: String, reason: String },
    UndoStart { step: String },
    UndoOk { step: String },
    UndoFailed { step: String, reason: String },
    JobEnd { state: JobState, cancelled: bool, cancel_ignored: bool },
}

/// One thing the host does.
#[derive(Clone, Debug, PartialEq)]
pub enum Call {
    Log(Journal),
    /// Show step `index` (`onStep`). The records are [`JobRunner::records`].
    Emit(usize),
    /// The job's own guard (`opts.guard`).
    Guard,
    /// The protocol runner's own stop (`assertMayContinue`). Never asked in a put-back job.
    MayContinue,
    /// Run step `index`. After `limit_ms` without an end the host answers [`Answer::TimedOut`].
    Run {
        index: usize,
        limit_ms: f64,
    },
    Undo(usize),
    BeginPutBack,
    EndPutBack,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ThrownKind {
    Other,
    /// A write step that already put its own change back, and proved it.
    AlreadyRolledBack,
    /// A write step that stopped before it sent anything.
    NothingSent,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Thrown {
    pub kind: ThrownKind,
    pub message: String,
}

#[derive(Clone, Debug)]
pub enum Answer {
    /// Done. For a step run, `detail` is the short text it returned, if any.
    Ok {
        detail: Option<String>,
    },
    Threw(Thrown),
    /// Only for [`Call::Run`].
    TimedOut,
}

#[derive(Clone, Debug)]
pub struct Reply {
    pub answer: Answer,
    /// The host's clock when it answered.
    pub now: f64,
    /// Whether Cancel has been pressed, when it answered.
    pub aborted: bool,
}

#[derive(Debug)]
pub enum Step {
    Call(Call),
    Finished(JobReport),
    /// The run itself failed (the journal or the screen threw outside a step). There is no report.
    Failed(Thrown),
    /// A reply with no call outstanding. Nothing happens.
    Misuse,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Busy;

impl Busy {
    pub const MESSAGE: &'static str = "Another job is running on this car. Wait for it to finish.";
}

/// Which call is outstanding.
#[derive(Clone, Copy, Debug)]
enum At {
    Start,
    CancelLogged,
    ShownRunning,
    Guarded,
    Allowed,
    Announced,
    Ran,
    LoggedOk,
    ShownOk,
    ShownFailed,
    LoggedFailed,
    BeganPutBack,
    UndoAnnounced,
    Undid,
    UndoLoggedOk,
    UndoLoggedFailed,
    EndedPutBack,
    Ended,
}

struct Failure {
    i: usize,
    reason: String,
    rolled_back: bool,
    cancelled: bool,
}

struct Machine {
    job: JobSpec,
    opts: Options,
    recs: Vec<StepRecord>,
    at: At,
    i: usize,
    t0: f64,
    finished: Vec<usize>,
    wrote: bool,
    aborted: bool,
    failure: Option<Failure>,
    caught: Option<Thrown>,
    undo: Vec<usize>,
    u: usize,
    all_undone: bool,
    report: Option<JobReport>,
}

/// The end state of a job that stopped early. `undos` is how many steps were there to put back.
pub(crate) fn stopped_state(wrote: bool, undos: usize, rolled_back: bool, all_undone: bool) -> JobState {
    if !wrote {
        JobState::Aborted
    } else if undos == 0 {
        if rolled_back {
            JobState::RolledBack
        } else {
            JobState::Changed
        }
    } else if all_undone {
        JobState::RolledBack
    } else {
        JobState::RollbackFailed
    }
}

impl Machine {
    fn call(&mut self, at: At, call: Call) -> Step {
        self.at = at;
        Step::Call(call)
    }

    fn report_of(&self, state: JobState, reason: Option<String>) -> JobReport {
        JobReport {
            job_id: self.job.id.clone(),
            title: self.job.title.clone(),
            state,
            reason,
            steps: self.recs.clone(),
            checklist: Vec::new(),
            cancelled: false,
            cancel_ignored: false,
        }
    }

    /// The top of the step loop.
    fn next_step(&mut self) -> Step {
        if self.i >= self.job.steps.len() {
            return self.after_loop();
        }
        // Cancel is honoured between steps. A put-back job stops listening once its write has started.
        if self.aborted && !(self.opts.finish_once_writing && self.wrote) {
            let reason = if self.wrote { "Cancelled after the first write." } else { "Cancelled. Nothing was changed." };
            self.failure = Some(Failure { i: self.i, reason: reason.into(), rolled_back: false, cancelled: true });
            self.recs[self.i].state = StepState::Skipped;
            let line = Journal::CancelHonoured { before_step: self.job.steps[self.i].id.clone(), wrote: self.wrote };
            return self.call(At::CancelLogged, Call::Log(line));
        }
        self.recs[self.i].state = StepState::Running;
        self.call(At::ShownRunning, Call::Emit(self.i))
    }

    fn announce(&mut self) -> Step {
        let s = &self.job.steps[self.i];
        let line = Journal::StepStart { step: s.id.clone(), kind: s.kind };
        self.call(At::Announced, Call::Log(line))
    }

    fn step_failed(&mut self, thrown: Thrown, now: f64) -> Step {
        let rec = &mut self.recs[self.i];
        rec.state = StepState::Failed;
        rec.detail = Some(thrown.message.clone());
        rec.ms = now - self.t0;
        self.caught = Some(thrown);
        self.call(At::ShownFailed, Call::Emit(self.i))
    }

    fn after_loop(&mut self) -> Step {
        let Some(f) = &self.failure else {
            let r = self.report_of(JobState::Done, None);
            return self.end(r);
        };
        let (i, reason) = (f.i, f.reason.clone());
        for rec in self.recs.iter_mut().skip(i + 1) {
            rec.state = StepState::Skipped;
        }
        let line = Journal::StepFailed { step: self.job.steps[i].id.clone(), reason };
        self.call(At::LoggedFailed, Call::Log(line))
    }

    fn unwind(&mut self) -> Step {
        let Some(f) = &self.failure else { return Step::Misuse };
        let (i, reason, rolled_back) = (f.i, f.reason.clone(), f.rolled_back);
        // Nothing was written: the car is as it was.
        if !self.wrote {
            let r = self.report_of(stopped_state(false, 0, rolled_back, true), Some(reason));
            return self.end(r);
        }
        // Put changes back, newest first. The failed write step itself is undone too, since its bytes may have landed.
        let mut todo = self.finished.clone();
        if !rolled_back {
            todo.push(i);
        }
        todo.sort_unstable_by(|a, b| b.cmp(a));
        todo.dedup();
        todo.retain(|&k| self.job.steps[k].has_undo);
        if todo.is_empty() {
            let r = self.report_of(stopped_state(true, 0, rolled_back, true), Some(reason));
            return self.end(r);
        }
        self.undo = todo;
        self.u = 0;
        self.all_undone = true;
        // Putting the saved copy back is never held up by the breaker or the error budget.
        self.call(At::BeganPutBack, Call::BeginPutBack)
    }

    fn next_undo(&mut self) -> Step {
        let Some(&k) = self.undo.get(self.u) else { return self.call(At::EndedPutBack, Call::EndPutBack) };
        let line = Journal::UndoStart { step: self.recs[k].id.clone() };
        self.call(At::UndoAnnounced, Call::Log(line))
    }

    fn undo_failed(&mut self, thrown: Thrown) -> Step {
        let k = self.undo[self.u];
        let rec = &mut self.recs[k];
        rec.state = StepState::UndoFailed;
        rec.detail = Some(thrown.message.clone());
        self.all_undone = false;
        let line = Journal::UndoFailed { step: rec.id.clone(), reason: thrown.message };
        self.call(At::UndoLoggedFailed, Call::Log(line))
    }

    fn end(&mut self, mut r: JobReport) -> Step {
        if self.failure.as_ref().is_some_and(|f| f.cancelled) {
            r.cancelled = true;
            r.reason = Some(cancel_reason(r.state, &self.recs));
        } else if r.state == JobState::Done && self.aborted {
            r.cancel_ignored = true;
        }
        let line = Journal::JobEnd { state: r.state, cancelled: r.cancelled, cancel_ignored: r.cancel_ignored };
        self.report = Some(r);
        self.call(At::Ended, Call::Log(line))
    }

    fn resume(&mut self, reply: Reply) -> Step {
        let Reply { answer, now, aborted } = reply;
        // `AbortSignal` latches: a Cancel once seen is never taken back by a later reply.
        self.aborted |= aborted;
        let (detail, thrown) = match answer {
            Answer::Ok { detail } => (detail, None),
            Answer::Threw(t) => (None, Some(t)),
            Answer::TimedOut => {
                let limit = self.opts.step_timeout_ms.unwrap_or(30_000.0);
                let label = self.job.steps.get(self.i).map_or("", |s| s.label.as_str());
                let message = format!("\"{label}\" took longer than {} s, so the job stopped", num_to_string((limit / 1000.0 + 0.5).floor()));
                (None, Some(Thrown { kind: ThrownKind::Other, message }))
            }
        };
        match self.at {
            // Outside any step: a throw ends the run with no report.
            At::Start
            | At::CancelLogged
            | At::ShownRunning
            | At::ShownFailed
            | At::LoggedFailed
            | At::BeganPutBack
            | At::UndoLoggedFailed
            | At::EndedPutBack
            | At::Ended
                if thrown.is_some() =>
            {
                Step::Failed(thrown.unwrap_or(Thrown { kind: ThrownKind::Other, message: String::new() }))
            }
            At::Start => self.next_step(),
            At::CancelLogged => self.after_loop(),
            At::ShownRunning => {
                self.t0 = now;
                // Journal first. If it cannot be written, the step does not run.
                self.call(At::Guarded, Call::Guard)
            }
            At::Guarded | At::Allowed | At::Announced | At::Ran | At::LoggedOk | At::ShownOk if thrown.is_some() => match thrown {
                Some(t) => self.step_failed(t, now),
                None => Step::Misuse,
            },
            At::Guarded if !self.opts.finish_once_writing => self.call(At::Allowed, Call::MayContinue),
            At::Guarded | At::Allowed => self.announce(),
            At::Announced => {
                if self.job.steps[self.i].kind == Kind::Write {
                    self.wrote = true;
                }
                let limit_ms = self.opts.step_timeout_ms.unwrap_or(30_000.0);
                self.call(At::Ran, Call::Run { index: self.i, limit_ms })
            }
            At::Ran => {
                let rec = &mut self.recs[self.i];
                rec.state = StepState::Ok;
                if detail.is_some() {
                    rec.detail = detail;
                }
                rec.ms = now - self.t0;
                self.finished.push(self.i);
                let line = Journal::StepOk { step: self.job.steps[self.i].id.clone() };
                self.call(At::LoggedOk, Call::Log(line))
            }
            At::LoggedOk => self.call(At::ShownOk, Call::Emit(self.i)),
            At::ShownOk => {
                self.i += 1;
                self.next_step()
            }
            At::ShownFailed => {
                let Some(t) = self.caught.take() else { return Step::Misuse };
                // A write step that says it sent nothing leaves the job as it was before that step.
                let nothing = t.kind == ThrownKind::NothingSent;
                if nothing {
                    self.wrote = self.finished.iter().any(|&k| self.job.steps[k].kind == Kind::Write);
                }
                self.failure =
                    Some(Failure { i: self.i, reason: t.message, rolled_back: t.kind == ThrownKind::AlreadyRolledBack, cancelled: nothing && self.aborted });
                self.after_loop()
            }
            At::LoggedFailed => self.unwind(),
            At::BeganPutBack => self.next_undo(),
            At::UndoAnnounced => match thrown {
                Some(t) => self.undo_failed(t),
                None => self.call(At::Undid, Call::Undo(self.undo[self.u])),
            },
            At::Undid => match thrown {
                Some(t) => self.undo_failed(t),
                None => {
                    let rec = &mut self.recs[self.undo[self.u]];
                    rec.state = StepState::Undone;
                    let line = Journal::UndoOk { step: rec.id.clone() };
                    self.call(At::UndoLoggedOk, Call::Log(line))
                }
            },
            At::UndoLoggedOk => match thrown {
                Some(t) => self.undo_failed(t),
                None => {
                    self.u += 1;
                    self.next_undo()
                }
            },
            At::UndoLoggedFailed => {
                self.u += 1;
                self.next_undo()
            }
            At::EndedPutBack => {
                let Some(f) = &self.failure else { return Step::Misuse };
                let state = stopped_state(true, self.undo.len(), f.rolled_back, self.all_undone);
                let r = self.report_of(state, Some(f.reason.clone()));
                self.end(r)
            }
            At::Ended => match self.report.take() {
                Some(r) => Step::Finished(r),
                None => Step::Misuse,
            },
        }
    }
}

/// One job at a time.
#[derive(Default)]
pub struct JobRunner {
    machine: Option<Box<Machine>>,
    last: Vec<StepRecord>,
}

impl JobRunner {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn is_busy(&self) -> bool {
        self.machine.is_some()
    }

    /// The step records of the job in progress, or of the last one.
    pub fn records(&self) -> &[StepRecord] {
        self.machine.as_ref().map_or(&self.last, |m| &m.recs)
    }

    pub fn start(&mut self, job: JobSpec, opts: Options) -> Result<Step, Busy> {
        if self.machine.is_some() {
            return Err(Busy);
        }
        let recs = job
            .steps
            .iter()
            .map(|s| StepRecord { id: s.id.clone(), label: s.label.clone(), kind: s.kind, state: StepState::Waiting, detail: None, ms: 0.0 })
            .collect();
        let title = job.title.clone();
        let mut m = Machine {
            job,
            opts,
            recs,
            at: At::Start,
            i: 0,
            t0: 0.0,
            finished: Vec::new(),
            wrote: false,
            aborted: false,
            failure: None,
            caught: None,
            undo: Vec::new(),
            u: 0,
            all_undone: true,
            report: None,
        };
        let first = m.call(At::Start, Call::Log(Journal::JobStart { title }));
        self.machine = Some(Box::new(m));
        Ok(first)
    }

    /// The host's answer to the outstanding call.
    pub fn resume(&mut self, reply: Reply) -> Step {
        let Some(m) = self.machine.as_mut() else { return Step::Misuse };
        let step = m.resume(reply);
        if matches!(step, Step::Finished(_) | Step::Failed(_)) {
            self.last = self.machine.take().map(|m| m.recs).unwrap_or_default();
        }
        step
    }
}
