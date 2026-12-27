//! Drives the machines with a host made of bytes, and checks what must hold whatever the host does.
//! Used by the property tests and by the fuzz target.

use opendiag_job::*;

pub struct Bytes<'a>(&'a [u8]);

impl Bytes<'_> {
    /// Zero once the input is used up, which is the well-behaved answer, so every run ends.
    fn next(&mut self) -> u8 {
        let Some((&first, rest)) = self.0.split_first() else { return 0 };
        self.0 = rest;
        first
    }
}

fn text(b: &mut Bytes) -> String {
    ["", "it stopped", "  ", "with notes"][usize::from(b.next() % 4)].to_string()
}

pub fn run_job(input: &[u8]) {
    let mut b = Bytes(input);
    let kinds = [Kind::Write, Kind::Check, Kind::Read, Kind::Backup, Kind::Verify, Kind::Report];
    let steps: Vec<StepSpec> = (0..b.next() % 7)
        .map(|i| {
            let x = b.next();
            StepSpec { id: format!("s{i}"), label: format!("Step {i}"), kind: kinds[usize::from(x % 6)], has_undo: x >= 128 }
        })
        .collect();
    let opts = Options { step_timeout_ms: None, finish_once_writing: b.next() % 5 == 1 };
    let mut runner = JobRunner::new();
    let mut step = runner.start(JobSpec { id: "j".into(), title: "t".into(), steps: steps.clone() }, opts).unwrap();
    let mut aborted = false;
    let mut ran = Vec::new();
    let mut bad_run = false;
    for _ in 0..1000 {
        let call = match step {
            Step::Call(c) => c,
            Step::Failed(_) => return assert!(!runner.is_busy()),
            Step::Misuse => panic!("misuse"),
            Step::Finished(r) => {
                assert!(!runner.is_busy());
                if r.state == JobState::Done {
                    assert!(!bad_run && !r.cancelled && ran.len() == steps.len() && r.steps.iter().all(|s| s.state == StepState::Ok));
                }
                if r.state == JobState::Aborted {
                    assert!(r.steps.iter().all(|s| !matches!(s.state, StepState::Undone | StepState::UndoFailed)));
                }
                if r.state == JobState::RolledBack {
                    assert!(r.steps.iter().all(|s| s.state != StepState::UndoFailed));
                }
                return;
            }
        };
        let x = b.next();
        aborted |= x % 17 == 3;
        let answer = if x % 11 == 5 {
            let kind = [ThrownKind::Other, ThrownKind::NothingSent, ThrownKind::AlreadyRolledBack][usize::from(x / 11 % 3)];
            Answer::Threw(Thrown { kind, message: text(&mut b) })
        } else {
            Answer::Ok { detail: None }
        };
        if let Call::Run { index, .. } = call {
            assert!(!bad_run, "a step ran after one failed");
            ran.push(index);
            bad_run |= matches!(answer, Answer::Threw(_));
        }
        step = runner.resume(Reply { answer, now: 0.0, aborted });
    }
    panic!("the job did not end");
}

fn job(b: &mut Bytes) -> JobReport {
    let x = b.next();
    let states = [JobState::Done, JobState::Aborted, JobState::RolledBack, JobState::RollbackFailed, JobState::Changed];
    JobReport {
        job_id: "w".into(),
        title: "w".into(),
        state: states[usize::from(x % 5)],
        reason: Some(text(b)),
        steps: Vec::new(),
        checklist: vec![Checklist {
            phase: "post".into(),
            blocked: x % 7 == 3,
            offer_rollback: true,
            results: vec![CheckResult { offer_rollback: x % 2 == 0, reason: text(b) }],
        }],
        cancelled: x % 13 == 7,
        cancel_ignored: false,
    }
}

fn feed(b: &mut Bytes, t: &mut Tracker) {
    for _ in 0..b.next() % 8 {
        let x = b.next();
        if x % 4 == 0 {
            t.engine(["intent", "canary_ok", "other"][usize::from(x / 4 % 3)]);
        } else {
            let id = ["write", "gate", "preflight", "read", "arm", "postflight", "report", "x"][usize::from(x % 8)];
            let state = [StepState::Running, StepState::Ok, StepState::Failed][usize::from(x / 8 % 3)];
            let phase = [Phase::Write, Phase::Review, Phase::Undo][usize::from(x / 24 % 3)];
            t.step(phase, &StepRecord { id: id.into(), label: id.into(), kind: Kind::Write, state, detail: None, ms: 0.0 });
        }
    }
}

fn check_report(r: &AssistReport, read: Option<CarHolds>, open: Option<f64>) {
    let claims = matches!(r.end, AssistEnd::Done | AssistEnd::CanaryPassed | AssistEnd::NeedsAnswer);
    if claims {
        assert!(r.verified && read == Some(r.car_holds), "a claim about the car without a read: {r:?}");
    }
    if r.verified {
        assert_eq!(read, Some(r.car_holds));
    }
    if open.is_some_and(|n| n > 0.0) {
        assert!(matches!(r.end, AssistEnd::Refused | AssistEnd::Recovered | AssistEnd::NeedsAttention), "open write, yet {r:?}");
    }
    if r.end == AssistEnd::CanaryPassed {
        assert!(r.car_holds == CarHolds::Original && !r.changed);
    }
}

pub fn run_assist(input: &[u8]) {
    let mut b = Bytes(input);
    let mut t = Tracker::new();
    let (mut a, mut step) = Assist::start(b.next() % 4 == 1, &mut t);
    let mut read = None;
    let mut open = None;
    let mut answers = 0;
    for _ in 0..200 {
        let call = match step {
            PortStep::Call(c) => c,
            PortStep::Failed(_) | PortStep::Misuse => {
                assert!(!matches!(step, PortStep::Misuse), "misuse");
                return;
            }
            PortStep::Finished(run) => {
                check_report(&run.report, read, open);
                assert_eq!(t.current(), None);
                answers += 1;
                if answers > 3 {
                    return;
                }
                let choice = if b.next() % 2 == 0 { Choice::Keep } else { Choice::PutBack };
                (a, step) = Assist::answer(&run, choice);
                if matches!(step, PortStep::Failed(_)) {
                    return;
                }
                (read, open) = (None, None);
                continue;
            }
        };
        let x = b.next();
        let answer = if x % 13 == 5 {
            if call == PortCall::Holds {
                read = Some(CarHolds::Unreadable);
            }
            if call == PortCall::Unfinished {
                open = Some(1.0);
            }
            PortAnswer::Threw(PortThrown { message: text(&mut b), refusal: x > 128 })
        } else {
            match call {
                PortCall::Identify => {
                    PortAnswer::Identified { summary: text(&mut b), unfinished: f64::from(u8::from(x % 9 == 1)), stopped: f64::from(u8::from(x % 9 == 2)) }
                }
                PortCall::RecoverUnfinished | PortCall::PutBack => PortAnswer::Outcome(Outcome { ok: x % 2 == 0, message: text(&mut b) }),
                PortCall::Review => {
                    feed(&mut b, &mut t);
                    PortAnswer::Reviewed(Box::new(ReviewResult {
                        job: job(&mut b),
                        ok: x % 7 != 1,
                        from: "Off".into(),
                        to: "On".into(),
                        module: "body".into(),
                    }))
                }
                PortCall::VerifyCopies => PortAnswer::Copies { ok: x % 7 != 1, detail: text(&mut b), copies: None },
                PortCall::Write => {
                    feed(&mut b, &mut t);
                    PortAnswer::Wrote(Box::new(job(&mut b)))
                }
                PortCall::Holds => {
                    let h = [CarHolds::Intended, CarHolds::Original, CarHolds::Other, CarHolds::Unreadable][usize::from(x % 4)];
                    read = Some(h);
                    PortAnswer::Holds(h)
                }
                PortCall::Unfinished => {
                    let n = f64::from(u8::from(x % 5 == 1));
                    open = Some(n);
                    PortAnswer::Count(n)
                }
                PortCall::StopRequested => PortAnswer::Bool(x % 11 == 1),
                _ => PortAnswer::Done,
            }
        };
        step = a.resume(answer, &mut t);
    }
    panic!("the assisted job did not end");
}
