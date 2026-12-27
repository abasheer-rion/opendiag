//! Corners the recorded scenarios rarely reach, each read off `jobs.ts` and `assist.ts`.

use opendiag_job::*;

fn record(label: &str, kind: Kind, state: StepState) -> StepRecord {
    StepRecord { id: label.into(), label: label.into(), kind, state, detail: None, ms: 0.0 }
}

#[test]
fn a_cancelled_changed_job_names_only_the_writes_that_may_have_landed() {
    let steps = [
        record("First Write", Kind::Write, StepState::Ok),
        record("Failed Write", Kind::Write, StepState::Failed),
        record("Skipped Write", Kind::Write, StepState::Skipped),
        record("Read", Kind::Read, StepState::Ok),
    ];
    assert_eq!(
        cancel_reason(JobState::Changed, &steps),
        "Stopped by you. What was already sent (first write, failed write) stays on the car and cannot be put back by this job. The saved copy is in the vault."
    );
}

#[test]
fn a_blocked_or_unoffered_post_check_asks_nothing() {
    let job = |blocked, offer| JobReport {
        job_id: "w".into(),
        title: "w".into(),
        state: JobState::Done,
        reason: None,
        steps: Vec::new(),
        checklist: vec![Checklist {
            phase: "post".into(),
            blocked,
            offer_rollback: offer,
            results: vec![CheckResult { offer_rollback: true, reason: "why".into() }],
        }],
        cancelled: false,
        cancel_ignored: false,
    };
    assert_eq!(postflight_question(Some(&job(false, true))), Some("why"));
    assert_eq!(postflight_question(Some(&job(true, true))), None);
    assert_eq!(postflight_question(Some(&job(false, false))), None);
}

fn threw(message: &str) -> PortAnswer {
    PortAnswer::Threw(PortThrown { message: message.into(), refusal: false })
}

/// Up to the write call, then the write throws with the tracker as given.
fn write_throws(feed: impl Fn(&mut Tracker)) -> PortStep {
    let mut t = Tracker::new();
    let (mut a, _) = Assist::start(false, &mut t);
    a.resume(PortAnswer::Identified { summary: "car".into(), unfinished: 0.0, stopped: 0.0 }, &mut t);
    a.resume(PortAnswer::Bool(false), &mut t);
    let job = JobReport {
        job_id: "r".into(),
        title: "r".into(),
        state: JobState::Done,
        reason: None,
        steps: Vec::new(),
        checklist: Vec::new(),
        cancelled: false,
        cancel_ignored: false,
    };
    a.resume(PortAnswer::Reviewed(Box::new(ReviewResult { job, ok: true, from: "Off".into(), to: "On".into(), module: "body".into() })), &mut t);
    a.resume(PortAnswer::Bool(false), &mut t);
    a.resume(PortAnswer::Copies { ok: true, detail: "saved".into(), copies: None }, &mut t);
    assert!(matches!(a.resume(PortAnswer::Bool(false), &mut t), PortStep::Call(PortCall::Write)));
    feed(&mut t);
    a.resume(threw("boom"), &mut t)
}

#[test]
fn a_write_that_threw_is_read_back_whenever_anything_may_have_gone_out() {
    let asks_whether_stopped = |s| matches!(s, PortStep::Call(PortCall::StopRequested));
    let reads_the_car = |s| matches!(s, PortStep::Call(PortCall::Holds));
    assert!(asks_whether_stopped(write_throws(|_| ())), "nothing went out");
    assert!(reads_the_car(write_throws(|t| t.engine("intent"))), "a frame was journaled");
    assert!(reads_the_car(write_throws(|t| t.step(Phase::Write, &record("write", Kind::Write, StepState::Running)))), "the write step started");
}

#[test]
fn a_recovery_that_threw_keeps_its_words_and_nothing_happens_after_the_end() {
    let mut t = Tracker::new();
    let (mut a, _) = Assist::start(false, &mut t);
    a.resume(PortAnswer::Identified { summary: "car".into(), unfinished: 1.0, stopped: 0.0 }, &mut t);
    a.resume(threw("no answer"), &mut t);
    a.resume(PortAnswer::Bool(false), &mut t);
    a.resume(PortAnswer::Done, &mut t);
    a.resume(PortAnswer::Count(0.0), &mut t);
    let PortStep::Finished(run) = a.resume(PortAnswer::Done, &mut t) else { panic!("not finished") };
    assert_eq!(run.report.lines, ["no answer"]);
    assert!(matches!(a.resume(threw("late"), &mut t), PortStep::Misuse));
}

/// `AbortSignal` latches: once Cancel was seen it stays pressed, whatever a later reply says.
#[test]
fn a_cancel_once_seen_is_not_taken_back() {
    let step = |id: &str| StepSpec { id: id.into(), label: id.into(), kind: Kind::Write, has_undo: false };
    let mut runner = JobRunner::new();
    let mut next = runner.start(JobSpec { id: "j".into(), title: "t".into(), steps: vec![step("a"), step("b")] }, Options::default()).unwrap();
    for _ in 0..40 {
        match next {
            Step::Call(call) => {
                // Cancel is seen on the reply to the first write only.
                let aborted = matches!(call, Call::Run { index: 0, .. });
                assert!(!matches!(call, Call::Run { index: 1, .. }), "wrote after Cancel");
                next = runner.resume(Reply { answer: Answer::Ok { detail: None }, now: 0.0, aborted });
            }
            Step::Finished(report) => return assert!(report.cancelled && report.state == JobState::Changed),
            other => panic!("{other:?}"),
        }
    }
    panic!("the job did not end");
}
