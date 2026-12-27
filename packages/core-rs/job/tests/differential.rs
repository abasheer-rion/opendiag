//! Replays what the TypeScript did (`packages/core/test/rs-job-record.ts`): the Rust machines must make the same host calls in
//! the same order, show the same stepper after each, and end with the same report, word for word.
//!
//! `OPENDIAG_JOB_SCENARIOS=FILE` replays another recording (larger sizes, other seeds) instead of the committed one.

use opendiag_job::*;
use serde_json::{json, Value};

fn s(v: &Value) -> String {
    v.as_str().unwrap_or_else(|| panic!("not text: {v}")).to_string()
}
fn opt_s(v: &Value) -> Option<String> {
    v.as_str().map(str::to_string)
}
fn b(v: &Value) -> bool {
    v.as_bool().unwrap_or(false)
}
fn arr(v: &Value) -> &[Value] {
    v.as_array().unwrap_or_else(|| panic!("not a list: {v}"))
}
/// Numbers are written as JavaScript writes them (5, not 5.0).
fn num(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 9e15 {
        json!(x as i64)
    } else {
        json!(x)
    }
}

fn kind(v: &Value) -> Kind {
    match v.as_str() {
        Some("check") => Kind::Check,
        Some("read") => Kind::Read,
        Some("backup") => Kind::Backup,
        Some("write") => Kind::Write,
        Some("verify") => Kind::Verify,
        Some("report") => Kind::Report,
        other => panic!("kind {other:?}"),
    }
}

fn record(r: &StepRecord) -> Value {
    json!({"id": r.id, "label": r.label, "kind": r.kind.as_str(), "state": r.state.as_str(), "detail": r.detail, "ms": num(r.ms)})
}

fn job_report(j: &JobReport) -> Value {
    json!({"jobId": j.job_id, "title": j.title, "state": j.state.as_str(), "reason": j.reason, "steps": j.steps.iter().map(record).collect::<Vec<_>>(), "cancelled": j.cancelled, "cancelIgnored": j.cancel_ignored})
}

fn call_json(call: &Call, records: &[StepRecord]) -> Value {
    match call {
        Call::Log(line) => match line {
            Journal::JobStart { title } => json!(["log", "job_start", title]),
            Journal::CancelHonoured { before_step, wrote } => json!(["log", "cancel_honoured", before_step, wrote]),
            Journal::StepStart { step, kind } => json!(["log", "step_start", step, kind.as_str()]),
            Journal::StepOk { step } => json!(["log", "step_ok", step]),
            Journal::StepFailed { step, reason } => json!(["log", "step_failed", step, reason]),
            Journal::UndoStart { step } => json!(["log", "undo_start", step]),
            Journal::UndoOk { step } => json!(["log", "undo_ok", step]),
            Journal::UndoFailed { step, reason } => json!(["log", "undo_failed", step, reason]),
            Journal::JobEnd { state, cancelled, cancel_ignored } => json!(["log", "job_end", state.as_str(), cancelled, cancel_ignored]),
        },
        Call::Emit(i) => json!(["emit", i, records.iter().map(record).collect::<Vec<_>>()]),
        Call::Guard => json!(["guard"]),
        Call::MayContinue => json!(["mayContinue"]),
        Call::Run { index, limit_ms } => json!(["run", index, num(*limit_ms)]),
        Call::Undo(i) => json!(["undo", i]),
        Call::BeginPutBack => json!(["beginPutBack"]),
        Call::EndPutBack => json!(["endPutBack"]),
    }
}

fn reply_of(op: &Value) -> Reply {
    let answer = if b(&op["timeout"]) {
        Answer::TimedOut
    } else if let Some(t) = op.get("threw") {
        let k = match t[0].as_str() {
            Some("NothingSent") => ThrownKind::NothingSent,
            Some("AlreadyRolledBack") => ThrownKind::AlreadyRolledBack,
            _ => ThrownKind::Other,
        };
        Answer::Threw(Thrown { kind: k, message: s(&t[1]) })
    } else {
        Answer::Ok { detail: opt_s(&op["ok"]) }
    };
    Reply { answer, now: op["now"].as_f64().unwrap(), aborted: b(&op["aborted"]) }
}

fn job_scenario(v: &Value, at: &str) {
    let spec = JobSpec {
        id: s(&v["job"]["id"]),
        title: s(&v["job"]["title"]),
        steps: arr(&v["job"]["steps"])
            .iter()
            .map(|x| StepSpec { id: s(&x["id"]), label: s(&x["label"]), kind: kind(&x["kind"]), has_undo: b(&x["undo"]) })
            .collect(),
    };
    let opts = Options { step_timeout_ms: v["opts"]["timeout"].as_f64(), finish_once_writing: b(&v["opts"]["finishOnce"]) };
    let mut runner = JobRunner::new();
    let mut step = runner.start(spec.clone(), opts).unwrap();
    for (i, op) in arr(&v["ops"]).iter().enumerate() {
        let Step::Call(call) = &step else { panic!("{at}: ended before call {i}, {}", op["call"]) };
        assert_eq!(call_json(call, runner.records()), op["call"], "{at} call {i}");
        assert!(runner.is_busy() && runner.start(spec.clone(), opts).is_err(), "{at}: a second job was let in");
        step = runner.resume(reply_of(op));
    }
    match step {
        Step::Finished(r) => assert_eq!(job_report(&r), v["end"]["report"], "{at}"),
        Step::Failed(t) => assert_eq!(json!(t.message), v["end"]["threw"], "{at}"),
        other => panic!("{at}: not finished: {other:?}"),
    }
    assert!(!runner.is_busy(), "{at}: still busy");
}

fn job_in(v: &Value) -> JobReport {
    JobReport {
        job_id: "w".into(),
        title: "Write".into(),
        state: match v["state"].as_str() {
            Some("done") => JobState::Done,
            Some("aborted") => JobState::Aborted,
            Some("rolled-back") => JobState::RolledBack,
            Some("rollback-failed") => JobState::RollbackFailed,
            Some("changed") => JobState::Changed,
            other => panic!("state {other:?}"),
        },
        reason: opt_s(&v["reason"]),
        steps: Vec::new(),
        checklist: arr(&v["checklist"])
            .iter()
            .map(|c| Checklist {
                phase: s(&c["phase"]),
                blocked: b(&c["blocked"]),
                offer_rollback: b(&c["offerRollback"]),
                results: arr(&c["results"]).iter().map(|x| CheckResult { offer_rollback: b(&x["offerRollback"]), reason: s(&x["reason"]) }).collect(),
            })
            .collect(),
        cancelled: b(&v["cancelled"]),
        cancel_ignored: false,
    }
}

fn phase(v: &Value) -> Phase {
    match v.as_str() {
        Some("review") => Phase::Review,
        Some("write") => Phase::Write,
        Some("undo") => Phase::Undo,
        other => panic!("phase {other:?}"),
    }
}
fn stage(v: &Value) -> StageId {
    STAGES.iter().find(|d| v.as_str() == Some(d.key)).unwrap_or_else(|| panic!("stage {v}")).id
}
fn step_state(v: &Value) -> StepState {
    use StepState::*;
    [Waiting, Running, Ok, Failed, Skipped, Undone, UndoFailed].into_iter().find(|x| v.as_str() == Some(x.as_str())).unwrap()
}

fn feed(t: &mut Tracker, f: &Value) {
    if f[0] == "engine" {
        t.engine(&s(&f[1]));
    } else {
        t.step(phase(&f[1]), &StepRecord { id: s(&f[2]), label: s(&f[2]), kind: Kind::Check, state: step_state(&f[3]), detail: opt_s(&f[4]), ms: 0.0 });
    }
}

fn views(t: &Tracker) -> Value {
    json!({
        "views": t.views().iter().map(|v| json!([v.id.as_str(), v.n, v.title, v.doing, v.state.as_str(), v.detail])).collect::<Vec<_>>(),
        "current": t.current().map(StageId::as_str),
        "failed": t.failed_stage().map(StageId::as_str),
        "canarySeen": t.canary_seen,
        "writeStarted": t.write_started,
        "sentFrames": t.sent_frames,
    })
}

fn copies(v: &Value) -> Option<CopyInfo> {
    v.as_array().map(|c| CopyInfo { vault_id: s(&c[0]), extra_copy: s(&c[1]), fingerprint: s(&c[2]) })
}
fn holds(v: &Value) -> CarHolds {
    use CarHolds::*;
    [Original, Intended, Other, Unreadable, NotRead].into_iter().find(|x| v.as_str() == Some(x.as_str())).unwrap()
}
fn outcome(v: &Value) -> Outcome {
    Outcome { ok: b(&v["ok"]), message: s(&v["message"]) }
}

fn assist_report(a: &AssistReport) -> Value {
    json!({
        "end": a.end.as_str(), "headline": a.headline, "lines": a.lines, "carHolds": a.car_holds.as_str(), "verified": a.verified,
        "wroteToCar": a.wrote_to_car, "changed": a.changed, "from": a.from, "to": a.to, "module": a.module,
        "copies": a.copies.as_ref().map(|c| json!([c.vault_id, c.extra_copy, c.fingerprint])),
        "canPutBack": a.can_put_back, "question": a.question.as_ref().map(|q| json!([q.text, q.keep, q.put_back])),
        "failedStage": a.failed_stage.map(StageId::as_str), "stoppedByOwner": a.stopped_by_owner, "canaryOnly": a.canary_only,
    })
}

fn run_json(r: &AssistRun) -> Value {
    json!({"report": assist_report(&r.report), "review": r.review.as_ref().map(|x| x.job.state.as_str()), "write": r.write.as_ref().map(|x| x.state.as_str()), "postWarn": r.post_warn})
}

fn port_call(c: &PortCall) -> Value {
    match c {
        PortCall::Identify => json!(["identify"]),
        PortCall::RecoverUnfinished => json!(["recover"]),
        PortCall::Review => json!(["review"]),
        PortCall::VerifyCopies => json!(["copies"]),
        PortCall::Write => json!(["write"]),
        PortCall::Holds => json!(["holds"]),
        PortCall::PutBack => json!(["putBack"]),
        PortCall::Unfinished => json!(["unfinished"]),
        PortCall::StopRequested => json!(["stopRequested"]),
        PortCall::Disarm => json!(["disarm"]),
        PortCall::AutoRecoveryLog => json!(["log", "assist_auto_recovery"]),
        PortCall::AutoPutBackLog => json!(["log", "assist_auto_put_back"]),
        PortCall::ReadAfterLog { job_state, holds } => json!(["log", "assist_read_after", job_state.as_str(), holds.as_str()]),
        PortCall::PutBackLog { ok, holds } => json!(["log", "assist_put_back", ok, holds.as_str()]),
        PortCall::EndLog { end, holds, verified, wrote } => json!(["log", "assist_end", end.as_str(), holds.as_str(), verified, wrote]),
    }
}

fn port_answer(call: &PortCall, op: &Value) -> PortAnswer {
    if let Some(t) = op.get("threw") {
        return PortAnswer::Threw(PortThrown { refusal: b(&t[0]), message: s(&t[1]) });
    }
    let v = &op["value"];
    match call {
        PortCall::Identify => {
            PortAnswer::Identified { summary: s(&v["summary"]), unfinished: v["unfinished"].as_f64().unwrap(), stopped: v["stopped"].as_f64().unwrap() }
        }
        PortCall::RecoverUnfinished | PortCall::PutBack => PortAnswer::Outcome(outcome(v)),
        PortCall::Review => PortAnswer::Reviewed(Box::new(ReviewResult {
            job: job_in(&v["job"]),
            ok: b(&v["ok"]),
            from: s(&v["from"]),
            to: s(&v["to"]),
            module: s(&v["module"]),
        })),
        PortCall::VerifyCopies => PortAnswer::Copies { ok: b(&v["ok"]), detail: s(&v["detail"]), copies: copies(&v["copies"]) },
        PortCall::Write => PortAnswer::Wrote(Box::new(job_in(v))),
        PortCall::Holds => PortAnswer::Holds(holds(v)),
        PortCall::Unfinished => PortAnswer::Count(v.as_f64().unwrap()),
        PortCall::StopRequested => PortAnswer::Bool(b(v)),
        _ => PortAnswer::Done,
    }
}

/// Drives one machine through the recorded calls and returns its end.
fn drive(a: &mut Assist, mut step: PortStep, t: &mut Tracker, ops: &[Value], at: &str) -> Result<Box<AssistRun>, String> {
    for (i, op) in ops.iter().enumerate() {
        let PortStep::Call(call) = &step else { panic!("{at}: ended before call {i}, {}", op["call"]) };
        let want = &op["call"];
        let got = port_call(call);
        // The review and write jobs feed the tracker while they run; the recording carries what they fed it.
        if matches!(call, PortCall::Review | PortCall::Write) {
            assert_eq!(got[0], want[0], "{at} call {i}");
            for f in arr(&want[1]) {
                feed(t, f);
            }
        } else {
            assert_eq!(&got, want, "{at} call {i}");
        }
        assert_eq!(views(t), op["views"], "{at} call {i} {got}: stepper");
        let call = call.clone();
        step = a.resume(port_answer(&call, op), t);
    }
    match step {
        PortStep::Finished(r) => Ok(r),
        PortStep::Failed(e) => Err(e.message),
        other => panic!("{at}: not finished: {other:?}"),
    }
}

fn run_scenario(v: &Value, at: &str) {
    let mut t = Tracker::new();
    let (mut a, step) = Assist::start(b(&v["canary"]), &mut t);
    let mut prior = match drive(&mut a, step, &mut t, arr(&v["ops"]), at) {
        Ok(r) => {
            assert_eq!(run_json(&r), v["end"]["run"], "{at}");
            Some(r)
        }
        Err(e) => {
            assert_eq!(json!(e), v["end"]["threw"], "{at}");
            None
        }
    };
    assert_eq!(views(&t), v["end"]["views"], "{at}: final stepper");
    for (i, x) in arr(&v["answers"]).iter().enumerate() {
        let at = format!("{at} answer {i}");
        let Some(p) = prior.take() else { panic!("{at}: nothing to answer") };
        let choice = if x["choice"] == "keep" { Choice::Keep } else { Choice::PutBack };
        let (mut a, step) = Assist::answer(&p, choice);
        match drive(&mut a, step, &mut t, arr(&x["ops"]), &at) {
            Ok(r) => {
                assert_eq!(run_json(&r), x["end"]["run"], "{at}");
                prior = Some(r);
            }
            Err(e) => assert_eq!(json!(e), x["end"]["threw"], "{at}"),
        }
    }
}

fn report_scenario(v: &Value, at: &str) {
    for (i, c) in arr(&v["cases"]).iter().enumerate() {
        let f = &c["facts"];
        let some = |k: &str| f.get(k).filter(|x| !x.is_null());
        let facts = ReportFacts {
            refusal: opt_s(&f["refusal"]),
            recovery: some("recovery").map(outcome),
            module: s(&f["module"]),
            from: s(&f["from"]),
            to: s(&f["to"]),
            review: some("review").map(job_in),
            write: some("write").map(job_in),
            copies: copies(&f["copies"]),
            holds: holds(&f["holds"]),
            wrote_to_car: b(&f["wroteToCar"]),
            stopped_by_owner: b(&f["stoppedByOwner"]),
            failed_stage: some("failedStage").map(stage),
            auto_put_back: some("autoPutBack").map(outcome),
            auto_recovery: some("autoRecovery").map(outcome),
            answered: some("answered").map(|x| if x == "keep" { Choice::Keep } else { Choice::PutBack }),
            post_warn: opt_s(&f["postWarn"]),
            canary_only: b(&f["canaryOnly"]),
            open_writes: f["openWrites"].as_f64(),
        };
        assert_eq!(assist_report(&build_report(&facts)), c["report"], "{at} case {i}: {f}");
    }
}

fn tracker_scenario(v: &Value, at: &str) {
    let mut t = Tracker::new();
    t.canary_only = b(&v["canary"]);
    for (i, x) in arr(&v["ops"]).iter().enumerate() {
        let op = &x["op"];
        match op[0].as_str().unwrap() {
            "part" => t.part(stage(&op[1]), &s(&op[2]), op[3].as_str()),
            "begin" => t.begin(stage(&op[1]), &s(&op[2])),
            "fail" => t.fail(stage(&op[1]), &s(&op[2])),
            "warn" => t.warn(stage(&op[1]), &s(&op[2])),
            "note" => t.note(stage(&op[1]), &s(&op[2])),
            "close" => t.close(),
            "stopped" => t.stopped(&s(&op[1])),
            "reported" => {
                let tone = match op[1].as_str() {
                    Some("ok") => Tone::Ok,
                    Some("warn") => Tone::Warn,
                    _ => Tone::Failed,
                };
                t.reported(tone, &s(&op[2]));
            }
            _ => feed(&mut t, op),
        }
        assert_eq!(views(&t), x["after"], "{at} op {i} {op}");
    }
}

fn tables(v: &Value) {
    let stages: Vec<Value> = STAGES.iter().map(|d| json!([d.key, d.n, d.title, d.doing, d.parts])).collect();
    assert_eq!(json!(stages), v["stages"]);
    for x in arr(&v["steps"]) {
        assert_eq!(json!(stage_of_step(phase(&x[0]), &s(&x[1])).map(StageId::as_str)), x[2], "{x}");
    }
}

#[test]
fn the_rust_job_engine_and_assisted_job_answer_as_the_typescript_does() {
    let path = std::env::var("OPENDIAG_JOB_SCENARIOS").unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/testdata/scenarios.jsonl").to_string());
    let text = std::fs::read_to_string(&path).unwrap();
    let mut seen = std::collections::BTreeMap::<String, usize>::new();
    for (n, line) in text.lines().enumerate() {
        let v: Value = serde_json::from_str(line).unwrap();
        let t = s(&v["t"]);
        let at = format!("line {} {t} seed {}", n + 1, v["seed"]);
        match t.as_str() {
            "job" => job_scenario(&v, &at),
            "run" => run_scenario(&v, &at),
            "report" => report_scenario(&v, &at),
            "tracker" => tracker_scenario(&v, &at),
            "tables" => tables(&v),
            other => panic!("{at}: unknown {other}"),
        }
        *seen.entry(t).or_default() += 1;
    }
    println!("replayed {seen:?}");
    // An empty or half-written recording must not pass.
    for t in ["job", "run", "report", "tracker", "tables"] {
        assert!(seen.get(t).is_some_and(|&c| c > 0), "no {t} scenario in {path}");
    }
}
