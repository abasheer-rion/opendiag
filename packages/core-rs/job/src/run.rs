//! The order of the assisted job (`runAssist` and `answerAssist` in `assist.ts`), as a state machine over the ports.
//! It cannot be told to skip a stage.

use crate::engine::{JobReport, JobState};
pub use crate::report::Choice;
use crate::report::{build_report, postflight_question, AssistEnd, AssistReport, CarHolds, CopyInfo, Outcome, ReportFacts};
use crate::tracker::{StageId, Tone, Tracker};

/// The colour of the last stage for each ending.
pub fn report_tone(end: AssistEnd) -> Tone {
    match end {
        AssistEnd::Done | AssistEnd::CanaryPassed | AssistEnd::LeftAsFound => Tone::Ok,
        AssistEnd::NeedsAnswer | AssistEnd::Recovered => Tone::Warn,
        AssistEnd::Refused | AssistEnd::NeedsAttention => Tone::Failed,
    }
}

#[derive(Clone, Debug)]
pub struct ReviewResult {
    pub job: JobReport,
    pub ok: bool,
    pub from: String,
    pub to: String,
    pub module: String,
}

#[derive(Clone, Debug, PartialEq)]
pub enum PortCall {
    Identify,
    RecoverUnfinished,
    Review,
    VerifyCopies,
    Write,
    Holds,
    PutBack,
    Unfinished,
    StopRequested,
    Disarm,
    AutoRecoveryLog,
    AutoPutBackLog,
    ReadAfterLog { job_state: JobState, holds: CarHolds },
    PutBackLog { ok: bool, holds: CarHolds },
    EndLog { end: AssistEnd, holds: CarHolds, verified: bool, wrote: bool },
}

#[derive(Clone, Debug)]
pub struct PortThrown {
    pub message: String,
    /// The throw was an `AssistRefusal`: its words are shown as they are.
    pub refusal: bool,
}

#[derive(Clone, Debug)]
pub enum PortAnswer {
    /// `Disarm` and the log calls.
    Done,
    Identified {
        summary: String,
        unfinished: f64,
        stopped: f64,
    },
    /// `RecoverUnfinished` and `PutBack`.
    Outcome(Outcome),
    Reviewed(Box<ReviewResult>),
    Copies {
        ok: bool,
        detail: String,
        copies: Option<CopyInfo>,
    },
    Wrote(Box<JobReport>),
    Holds(CarHolds),
    Count(f64),
    Bool(bool),
    Threw(PortThrown),
}

#[derive(Clone, Debug)]
pub struct AssistRun {
    pub report: AssistReport,
    pub review: Option<ReviewResult>,
    pub write: Option<JobReport>,
    pub post_warn: Option<String>,
}

#[derive(Debug)]
pub enum PortStep {
    Call(PortCall),
    Finished(Box<AssistRun>),
    /// The run itself failed: a port threw where the TypeScript does not catch it, or there was nothing to answer.
    Failed(PortThrown),
    /// An answer of the wrong kind, or after the end. Nothing happens.
    Misuse,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum At {
    Identify,
    Recover,
    StopAfterIdentify,
    Review,
    StopAfterReview,
    Copies,
    StopAfterCopies,
    Write,
    FirstHolds,
    ReadAfterLogged,
    Unfinished,
    AutoRecoveryLogged,
    AutoRecovered,
    HoldsAfterRecovery,
    AutoPutBackLogged,
    AutoPutBack,
    HoldsAfterPutBack,
    FinishStop,
    FinishDisarm,
    FinishOpen,
    FinishLogged,
    AnswerPutBack,
    AnswerHolds,
    AnswerLogged,
    AnswerOpen,
    Over,
}

pub struct Assist {
    at: At,
    canary: bool,
    facts: ReportFacts,
    review: Option<ReviewResult>,
    write: Option<JobReport>,
    post_warn: Option<String>,
    holds: CarHolds,
    put_back_ok: bool,
    done: Option<Box<AssistRun>>,
}

impl Assist {
    fn new(at: At, canary: bool, facts: ReportFacts) -> Self {
        Assist { at, canary, facts, review: None, write: None, post_warn: None, holds: CarHolds::NotRead, put_back_ok: false, done: None }
    }

    /// Stage 1 onwards. `canary` is the mode that tests the write path and never sends the change.
    pub fn start(canary: bool, t: &mut Tracker) -> (Self, PortStep) {
        t.canary_only = canary;
        let a = Self::new(At::Identify, canary, ReportFacts { canary_only: canary, ..ReportFacts::default() });
        t.begin(StageId::Identify, "identify");
        (a, PortStep::Call(PortCall::Identify))
    }

    /// The owner's answer to the yellow result, or the one-click put-back after a good job.
    pub fn answer(prior: &AssistRun, choice: Choice) -> (Self, PortStep) {
        let was = &prior.report;
        if !matches!(was.end, AssistEnd::NeedsAnswer | AssistEnd::Done) || was.canary_only {
            let a = Self::new(At::Over, false, ReportFacts::default());
            return (a, PortStep::Failed(PortThrown { message: "There is nothing to answer.".into(), refusal: true }));
        }
        let facts = ReportFacts {
            module: was.module.clone(),
            from: was.from.clone(),
            to: was.to.clone(),
            review: prior.review.as_ref().map(|r| r.job.clone()),
            write: prior.write.clone(),
            copies: was.copies.clone(),
            holds: was.car_holds,
            wrote_to_car: true,
            answered: Some(choice),
            post_warn: prior.post_warn.clone().filter(|w| !w.is_empty()),
            ..ReportFacts::default()
        };
        let mut a = Self::new(At::AnswerHolds, false, facts);
        a.review = prior.review.clone();
        a.write = prior.write.clone();
        a.post_warn = prior.post_warn.clone().filter(|w| !w.is_empty());
        let step = match choice {
            Choice::PutBack => a.call(At::AnswerPutBack, PortCall::PutBack),
            Choice::Keep => a.call(At::AnswerHolds, PortCall::Holds),
        };
        (a, step)
    }

    fn call(&mut self, at: At, c: PortCall) -> PortStep {
        self.at = at;
        PortStep::Call(c)
    }

    fn fail_run(&mut self, e: PortThrown) -> PortStep {
        self.at = At::Over;
        PortStep::Failed(e)
    }

    /// The first thing `finish` does is ask whether Stop was pressed.
    fn finish(&mut self) -> PortStep {
        self.call(At::FinishStop, PortCall::StopRequested)
    }

    fn close_out(&mut self, stop: bool, t: &mut Tracker) -> PortStep {
        let f = &mut self.facts;
        f.wrote_to_car =
            f.wrote_to_car || t.sent_frames > 0 || f.write.as_ref().is_some_and(|w| matches!(w.state, JobState::RollbackFailed | JobState::Changed));
        f.stopped_by_owner = f.stopped_by_owner || stop;
        let failed_at = t.failed_stage();
        if f.failed_stage.is_none() {
            f.failed_stage = failed_at;
        }
        let cancelled = f.write.as_ref().is_some_and(|j| j.cancelled) || f.review.as_ref().is_some_and(|r| r.cancelled);
        if failed_at.is_none() && (f.stopped_by_owner || cancelled) {
            t.stopped("Stopped by you.");
        }
        t.close();
        self.call(At::FinishDisarm, PortCall::Disarm)
    }

    fn after_write_threw(&mut self, t: &mut Tracker, wj: JobReport) -> PortStep {
        self.facts.write = Some(wj.clone());
        self.write = Some(wj);
        if !t.write_started && t.sent_frames == 0 {
            return self.finish();
        }
        self.call(At::FirstHolds, PortCall::Holds)
    }

    fn after_reads(&mut self, t: &mut Tracker) -> PortStep {
        let Some(wj) = self.write.as_ref() else { return PortStep::Misuse };
        let (state, holds, canary) = (wj.state, self.holds, self.canary);
        let expected = if canary { CarHolds::Original } else { CarHolds::Intended };
        let done = state == JobState::Done;
        if done && holds == expected {
            let text = if canary { "Read the module again: it still holds its original value." } else { "Read the module again: it holds the intended value." };
            t.part(StageId::Postflight, "final-read", Some(text));
        } else if done {
            let text = if holds == CarHolds::Unreadable {
                "The module could not be read after the job.".to_string()
            } else {
                format!("The module does not hold {}, although the job said it finished.", if canary { "its original value" } else { "the intended value" })
            };
            t.fail(StageId::Postflight, &text);
        } else if holds == CarHolds::Original {
            t.note(StageId::Postflight, "Read the module again: it holds its original value.");
        }
        if done && holds == CarHolds::Intended && !canary {
            if let Some(w) = postflight_question(self.write.as_ref()).filter(|w| !w.is_empty()).map(str::to_string) {
                t.warn(StageId::Postflight, &w);
                self.post_warn = Some(w.clone());
                self.facts.post_warn = Some(w);
            }
        }
        self.facts.holds = holds;
        self.finish()
    }

    /// The host's answer to the outstanding call. The tracker is the one the host also feeds during `Review` and `Write`.
    pub fn resume(&mut self, answer: PortAnswer, t: &mut Tracker) -> PortStep {
        use PortAnswer as A;
        match (self.at, answer) {
            (At::Over, _) => PortStep::Misuse,

            (At::Identify, A::Threw(e)) => {
                let why = if e.refusal { e.message } else { format!("The car could not be identified: {}", e.message) };
                t.fail(StageId::Identify, &why);
                self.facts.refusal = Some(why);
                self.finish()
            }
            (At::Identify, A::Identified { summary, unfinished, stopped }) => {
                if stopped > 0.0 {
                    let why = "A put-back was stopped on purpose earlier and is still open. Close it first, after checking the car. Nothing was sent.";
                    t.fail(StageId::Identify, why);
                    self.facts.refusal = Some(why.into());
                    return self.finish();
                }
                if unfinished > 0.0 {
                    t.note(StageId::Identify, "An earlier job did not finish. Finishing it before anything else.");
                    return self.call(At::Recover, PortCall::RecoverUnfinished);
                }
                t.part(StageId::Identify, "identify", Some(&summary));
                self.call(At::StopAfterIdentify, PortCall::StopRequested)
            }
            (At::Recover, a @ (A::Outcome(_) | A::Threw(_))) => {
                let r = outcome_of(a);
                if r.ok {
                    t.part(StageId::Identify, "identify", Some(&r.message));
                } else {
                    t.fail(StageId::Identify, &r.message);
                }
                self.facts.recovery = Some(r);
                self.finish()
            }
            (At::StopAfterIdentify, A::Bool(stop)) => {
                if stop {
                    return self.finish();
                }
                self.call(At::Review, PortCall::Review)
            }
            (At::Review, A::Threw(e)) => {
                t.fail(t.current().unwrap_or(StageId::Preflight), &e.message);
                self.facts.refusal = Some(e.message);
                self.finish()
            }
            (At::Review, A::Reviewed(rv)) => {
                self.facts.module = rv.module.clone();
                self.facts.from = rv.from.clone();
                self.facts.to = rv.to.clone();
                self.facts.review = Some(rv.job.clone());
                let ok = rv.ok;
                self.review = Some(*rv);
                if !ok {
                    return self.finish();
                }
                self.call(At::StopAfterReview, PortCall::StopRequested)
            }
            (At::StopAfterReview, A::Bool(stop)) => {
                if stop {
                    return self.finish();
                }
                t.begin(StageId::Backup, "copies");
                self.call(At::Copies, PortCall::VerifyCopies)
            }
            (At::Copies, a @ (A::Copies { .. } | A::Threw(_))) => {
                let (ok, detail, copies) = match a {
                    A::Copies { ok, detail, copies } => (ok, detail, copies),
                    A::Threw(e) => (false, e.message, None),
                    _ => return PortStep::Misuse,
                };
                if copies.is_some() {
                    self.facts.copies = copies;
                }
                if !ok {
                    t.fail(StageId::Backup, &detail);
                    if let Some(job) = self.facts.review.as_mut() {
                        job.state = JobState::Aborted;
                        job.reason = Some(detail);
                    }
                    return self.finish();
                }
                t.part(StageId::Backup, "copies", Some(&detail));
                self.call(At::StopAfterCopies, PortCall::StopRequested)
            }
            (At::StopAfterCopies, A::Bool(stop)) => {
                if stop {
                    return self.finish();
                }
                self.call(At::Write, PortCall::Write)
            }
            (At::Write, A::Wrote(wj)) => {
                self.facts.write = Some((*wj).clone());
                self.write = Some(*wj);
                self.call(At::FirstHolds, PortCall::Holds)
            }
            (At::Write, A::Threw(e)) => {
                // The write job threw. If a frame went out, the car is read and put right like any other ending.
                t.fail(t.current().unwrap_or(StageId::Dryrun), &e.message);
                let wj = JobReport {
                    job_id: String::new(),
                    title: String::new(),
                    state: JobState::Aborted,
                    reason: Some(e.message),
                    steps: Vec::new(),
                    checklist: Vec::new(),
                    cancelled: false,
                    cancel_ignored: false,
                };
                self.after_write_threw(t, wj)
            }
            (At::FirstHolds, a @ (A::Holds(_) | A::Threw(_))) => {
                self.holds = holds_of(a);
                let Some(job_state) = self.write.as_ref().map(|w| w.state) else { return PortStep::Misuse };
                let holds = self.holds;
                self.call(At::ReadAfterLogged, PortCall::ReadAfterLog { job_state, holds })
            }
            (At::ReadAfterLogged, A::Done) => {
                let Some(state) = self.write.as_ref().map(|w| w.state) else { return PortStep::Misuse };
                // A job that did not finish cleanly must leave the car as found.
                let reached = t.write_started || t.sent_frames > 0 || matches!(state, JobState::RollbackFailed | JobState::Changed);
                if state != JobState::Done && self.holds != CarHolds::Original && reached {
                    return self.call(At::Unfinished, PortCall::Unfinished);
                }
                self.after_reads(t)
            }
            (At::Unfinished, A::Count(n)) => {
                if n > 0.0 {
                    return self.call(At::AutoRecoveryLogged, PortCall::AutoRecoveryLog);
                }
                self.maybe_put_back(t)
            }
            (At::AutoRecoveryLogged, A::Done) => self.call(At::AutoRecovered, PortCall::RecoverUnfinished),
            (At::AutoRecovered, a @ (A::Outcome(_) | A::Threw(_))) => {
                self.facts.auto_recovery = Some(outcome_of(a));
                self.call(At::HoldsAfterRecovery, PortCall::Holds)
            }
            (At::HoldsAfterRecovery, a @ (A::Holds(_) | A::Threw(_))) => {
                self.holds = holds_of(a);
                self.maybe_put_back(t)
            }
            (At::AutoPutBackLogged, A::Done) => self.call(At::AutoPutBack, PortCall::PutBack),
            (At::AutoPutBack, a @ (A::Outcome(_) | A::Threw(_))) => {
                self.facts.auto_put_back = Some(outcome_of(a));
                self.call(At::HoldsAfterPutBack, PortCall::Holds)
            }
            (At::HoldsAfterPutBack, a @ (A::Holds(_) | A::Threw(_))) => {
                self.holds = holds_of(a);
                self.after_reads(t)
            }

            (At::FinishStop, A::Bool(stop)) => self.close_out(stop, t),
            // Writing is already off when this throws: the armed link ends with its job.
            (At::FinishDisarm, A::Done | A::Threw(_)) => self.call(At::FinishOpen, PortCall::Unfinished),
            (At::FinishOpen | At::AnswerOpen, a @ (A::Count(_) | A::Threw(_))) => {
                // A journal that cannot be counted is treated as one open write.
                self.facts.open_writes = Some(match a {
                    A::Count(n) => n,
                    _ => 1.0,
                });
                let report = build_report(&self.facts);
                let run = AssistRun { report, review: self.review.clone(), write: self.write.clone(), post_warn: self.post_warn.clone() };
                if self.at == At::AnswerOpen {
                    self.at = At::Over;
                    return PortStep::Finished(Box::new(run));
                }
                let r = &run.report;
                t.reported(report_tone(r.end), &r.headline);
                let log = PortCall::EndLog { end: r.end, holds: r.car_holds, verified: r.verified, wrote: r.wrote_to_car };
                self.done = Some(Box::new(run));
                self.call(At::FinishLogged, log)
            }
            (At::FinishLogged, A::Done) => {
                self.at = At::Over;
                self.done.take().map_or(PortStep::Misuse, PortStep::Finished)
            }

            (At::AnswerPutBack, a @ (A::Outcome(_) | A::Threw(_))) => {
                let r = outcome_of(a);
                self.put_back_ok = r.ok;
                self.facts.auto_put_back = Some(r);
                self.call(At::AnswerHolds, PortCall::Holds)
            }
            (At::AnswerHolds, a @ (A::Holds(_) | A::Threw(_))) => {
                self.facts.holds = holds_of(a);
                if self.facts.answered == Some(Choice::PutBack) {
                    let log = PortCall::PutBackLog { ok: self.put_back_ok, holds: self.facts.holds };
                    return self.call(At::AnswerLogged, log);
                }
                self.call(At::AnswerOpen, PortCall::Unfinished)
            }
            (At::AnswerLogged, A::Done) => self.call(At::AnswerOpen, PortCall::Unfinished),

            // Where the TypeScript has no catch, a throw ends the run.
            (_, A::Threw(e)) => self.fail_run(e),
            _ => PortStep::Misuse,
        }
    }

    fn maybe_put_back(&mut self, t: &mut Tracker) -> PortStep {
        if self.holds == CarHolds::Intended {
            return self.call(At::AutoPutBackLogged, PortCall::AutoPutBackLog);
        }
        self.after_reads(t)
    }
}

/// A recovery or put-back that threw is one that did not work.
fn outcome_of(a: PortAnswer) -> Outcome {
    match a {
        PortAnswer::Outcome(o) => o,
        PortAnswer::Threw(e) => Outcome { ok: false, message: e.message },
        _ => Outcome { ok: false, message: String::new() },
    }
}

/// A read that threw is an unreadable module.
fn holds_of(a: PortAnswer) -> CarHolds {
    match a {
        PortAnswer::Holds(h) => h,
        _ => CarHolds::Unreadable,
    }
}
