//! The job engine and the assisted job, ported from `packages/core/src/pro/jobs.ts` and `packages/core/src/pro/assist.ts`.
//!
//! - [`JobRunner`]: one job at a time. Journal line before each step, stop on a failed check, put changes back newest first.
//! - [`Tracker`]: the nine fixed stages the owner watches.
//! - [`build_report`]: the report. It only claims what a read taken after the job showed.
//! - [`Assist`]: the order of the whole assisted job, and the owner's answer to a yellow result.
//!
//! Sans-IO (design section 5): a machine answers with the next thing the host must do, the host does it and says how it went.
//! There is no car, clock, timer, file or callback in here, and no setting that skips a stage or loosens a check. No function
//! here produces bytes for the wire: every write is a job step the host runs through the armed link and its ceiling.
//!
//! Shadow only: the TypeScript stays authoritative. Where the two differ the TypeScript wins until it is changed first.
//! No car has run either of them.
#![forbid(unsafe_code)]

pub mod engine;
pub mod report;
pub mod run;
pub mod tracker;

pub use engine::{
    cancel_reason, Answer, Busy, Call, CheckResult, Checklist, JobReport, JobRunner, JobSpec, JobState, Journal, Kind, Options, Reply, Step, StepRecord,
    StepSpec, StepState, Thrown, ThrownKind,
};
pub use report::{build_report, postflight_question, AssistEnd, AssistReport, CarHolds, CopyInfo, Outcome, Question, ReportFacts};
pub use run::{report_tone, Assist, AssistRun, Choice, PortAnswer, PortCall, PortStep, PortThrown, ReviewResult};
pub use tracker::{stage_of_step, Phase, StageDef, StageId, StageState, StageView, Tone, Tracker, STAGES};

#[cfg(kani)]
mod proofs;
