//! The report of the assisted job (`buildAssistReport` in `assist.ts`). Every sentence about the car comes from `holds`, which is
//! a read taken after the job ended. Nothing here says the car is "as it was" unless that read showed it.

use crate::engine::{JobReport, JobState};
use crate::tracker::StageId;
use opendiag_link::js::num_to_string;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CarHolds {
    Original,
    Intended,
    Other,
    Unreadable,
    /// No read was taken.
    NotRead,
}

impl CarHolds {
    pub fn as_str(self) -> &'static str {
        match self {
            CarHolds::Original => "original",
            CarHolds::Intended => "intended",
            CarHolds::Other => "other",
            CarHolds::Unreadable => "unreadable",
            CarHolds::NotRead => "not-read",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AssistEnd {
    Refused,
    Done,
    CanaryPassed,
    NeedsAnswer,
    LeftAsFound,
    Recovered,
    NeedsAttention,
}

impl AssistEnd {
    pub fn as_str(self) -> &'static str {
        match self {
            AssistEnd::Refused => "refused",
            AssistEnd::Done => "done",
            AssistEnd::CanaryPassed => "canary-passed",
            AssistEnd::NeedsAnswer => "needs-answer",
            AssistEnd::LeftAsFound => "left-as-found",
            AssistEnd::Recovered => "recovered",
            AssistEnd::NeedsAttention => "needs-attention",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CopyInfo {
    pub vault_id: String,
    pub extra_copy: String,
    pub fingerprint: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Outcome {
    pub ok: bool,
    pub message: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Question {
    pub text: String,
    pub keep: &'static str,
    pub put_back: &'static str,
}

#[derive(Clone, Debug)]
pub struct AssistReport {
    pub end: AssistEnd,
    pub headline: String,
    pub lines: Vec<String>,
    pub car_holds: CarHolds,
    pub verified: bool,
    pub wrote_to_car: bool,
    pub changed: bool,
    pub from: String,
    pub to: String,
    pub module: String,
    pub copies: Option<CopyInfo>,
    pub can_put_back: bool,
    pub question: Option<Question>,
    pub failed_stage: Option<StageId>,
    pub stopped_by_owner: bool,
    pub canary_only: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Choice {
    Keep,
    PutBack,
}

#[derive(Clone, Debug)]
pub struct ReportFacts {
    pub refusal: Option<String>,
    pub recovery: Option<Outcome>,
    pub module: String,
    pub from: String,
    pub to: String,
    pub review: Option<JobReport>,
    pub write: Option<JobReport>,
    pub copies: Option<CopyInfo>,
    pub holds: CarHolds,
    pub wrote_to_car: bool,
    pub stopped_by_owner: bool,
    pub failed_stage: Option<StageId>,
    pub auto_put_back: Option<Outcome>,
    pub auto_recovery: Option<Outcome>,
    pub answered: Option<Choice>,
    pub post_warn: Option<String>,
    pub canary_only: bool,
    /// Open writes in the journal after everything else. Any left means the car is not confirmed.
    pub open_writes: Option<f64>,
}

impl Default for ReportFacts {
    fn default() -> Self {
        ReportFacts {
            refusal: None,
            recovery: None,
            module: String::new(),
            from: String::new(),
            to: String::new(),
            review: None,
            write: None,
            copies: None,
            holds: CarHolds::NotRead,
            wrote_to_car: false,
            stopped_by_owner: false,
            failed_stage: None,
            auto_put_back: None,
            auto_recovery: None,
            answered: None,
            post_warn: None,
            canary_only: false,
            open_writes: None,
        }
    }
}

/// The post-flight result that asks the owner, if the write job had one.
pub fn postflight_question(job: Option<&JobReport>) -> Option<&str> {
    let post = job?.checklist.iter().find(|c| c.phase == "post")?;
    if post.blocked || !post.offer_rollback {
        return None;
    }
    post.results.iter().find(|r| r.offer_rollback).map(|r| r.reason.as_str())
}

/// The white space `String.prototype.trim` removes.
fn js_space(c: char) -> bool {
    matches!(
        c,
        '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'
            ..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}'
    )
}

fn why_of(job: Option<&JobReport>) -> &str {
    job.and_then(|j| j.reason.as_deref()).unwrap_or("").trim_matches(js_space)
}

/// Why a run ended early, in one sentence. Never claims more than the job says.
fn stop_line(f: &ReportFacts) -> String {
    let job = f.write.as_ref().or(f.review.as_ref());
    if let Some(reason) = job.filter(|j| j.cancelled).and_then(|j| j.reason.as_deref()).filter(|r| !r.is_empty()) {
        return reason.to_string();
    }
    if f.stopped_by_owner {
        return "You pressed Stop.".into();
    }
    let why = why_of(job);
    if why.is_empty() {
        "It stopped before any change.".into()
    } else {
        format!("It stopped: {why}")
    }
}

/// Builds the report from facts.
pub fn build_report(f: &ReportFacts) -> AssistReport {
    let mut r = build_core(f);
    // A write the journal still shows as open is never "left as found", "done" or "passed", whatever a read said.
    let open = f.open_writes.unwrap_or(0.0);
    let refused = f.refusal.as_deref().is_some_and(|x| !x.is_empty());
    if open > 0.0
        && !refused
        && f.recovery.is_none()
        && matches!(r.end, AssistEnd::Done | AssistEnd::LeftAsFound | AssistEnd::CanaryPassed | AssistEnd::NeedsAnswer)
    {
        let showed = match r.car_holds {
            CarHolds::Intended => f.to.as_str(),
            CarHolds::Original => f.from.as_str(),
            _ => "a value",
        };
        let mut lines = vec![
            format!(
                "A write is still open in the app's journal ({}), so the app cannot call the car checked, even though the last read showed {showed}.",
                num_to_string(open)
            ),
            "Reconnect and press Start again: the app finishes the open write from its saved copy before it does anything else.".to_string(),
        ];
        if let Some(p) = f.auto_put_back.as_ref().filter(|p| !p.ok) {
            lines.push(format!("The put-back did not work: {}", p.message));
        }
        lines.extend(r.lines.drain(..).filter(|l| {
            let l = l.to_ascii_lowercase();
            l.contains("saved copy is in the vault") || l.contains("second copy")
        }));
        r.end = AssistEnd::NeedsAttention;
        r.headline = "Needs your attention. Do not drive or code until the car is checked.".into();
        r.lines = lines;
        r.verified = false;
        r.can_put_back = false;
        r.question = None;
    }
    r
}

fn build_core(f: &ReportFacts) -> AssistReport {
    let where_: Vec<String> = match &f.copies {
        None => Vec::new(),
        Some(c) => vec![
            format!("The saved copy is in the vault (reference {}).", c.fingerprint),
            if c.extra_copy.is_empty() { "No second copy was made.".to_string() } else { format!("A second copy is in {}.", c.extra_copy) },
        ],
    };
    let base = |end: AssistEnd, headline: String, lines: Vec<String>, car_holds: CarHolds, verified: bool, changed: bool, can_put_back: bool| AssistReport {
        end,
        headline,
        lines,
        car_holds,
        verified,
        wrote_to_car: f.wrote_to_car,
        changed,
        from: f.from.clone(),
        to: f.to.clone(),
        module: f.module.clone(),
        copies: f.copies.clone(),
        can_put_back,
        question: None,
        failed_stage: f.failed_stage,
        stopped_by_owner: f.stopped_by_owner,
        canary_only: f.canary_only,
    };
    let with_where = |mut lines: Vec<String>| {
        lines.extend(where_.iter().cloned());
        lines
    };
    let holds = f.holds;

    if let Some(refusal) = f.refusal.as_ref().filter(|x| !x.is_empty()) {
        let mut r =
            base(AssistEnd::Refused, "Did not start. Nothing was sent to the car.".into(), vec![refusal.clone()], CarHolds::NotRead, false, false, false);
        r.wrote_to_car = false;
        return r;
    }
    if let Some(rec) = &f.recovery {
        let (end, headline) = if rec.ok {
            (AssistEnd::Recovered, "An earlier job was left half done. The app finished it. Press Start again.")
        } else {
            (AssistEnd::NeedsAttention, "An earlier job was left half done and the app could not finish it. Do not drive or code.")
        };
        let mut r = base(end, headline.into(), vec![rec.message.clone()], CarHolds::NotRead, false, false, false);
        r.wrote_to_car = true;
        return r;
    }

    let job_done = f.write.as_ref().is_some_and(|w| w.state == JobState::Done);
    let (from, to) = (&f.from, &f.to);

    if f.canary_only && job_done && holds == CarHolds::Original {
        return base(
            AssistEnd::CanaryPassed,
            format!("Canary passed. The module took a write of its own value and still holds \"{from}\"."),
            with_where(vec![
                format!("The module holds {from}, confirmed by reading it again after the job."),
                "This run only tested the write path. The change itself was never sent, so nothing on the car is different.".into(),
                "Writing is switched off again.".into(),
            ]),
            CarHolds::Original,
            true,
            false,
            false,
        );
    }

    if f.answered == Some(Choice::PutBack) && holds == CarHolds::Intended {
        // The change is still on the car and the owner asked for it to go. This is yellow and asks again, never green.
        let why = f.auto_put_back.as_ref().map_or("the module was not in the state the app expected", |p| p.message.as_str());
        let mut r = base(
            AssistEnd::NeedsAnswer,
            format!("The put-back did not work. The car still holds \"{to}\"."),
            with_where(vec![
                format!("The module holds {to}, confirmed by reading it again."),
                format!("The put-back stopped: {why}"),
                "Nothing was left half written. Check the car, then try again.".into(),
            ]),
            CarHolds::Intended,
            true,
            true,
            f.copies.is_some(),
        );
        r.question = Some(Question {
            text: format!("The put-back stopped: {why} Try it again, or keep the change?"),
            keep: "Keep the change",
            put_back: "Try the put-back again",
        });
        return r;
    }

    if job_done && holds == CarHolds::Intended && !f.canary_only {
        let ask = f.post_warn.as_deref().filter(|a| !a.is_empty());
        if let (Some(ask), None) = (ask, f.answered) {
            let mut r = base(
                AssistEnd::NeedsAnswer,
                "The change is on the car, and one check needs your answer.".into(),
                with_where(vec![format!("The module holds {to}, confirmed by reading it again."), ask.to_string()]),
                CarHolds::Intended,
                true,
                true,
                f.copies.is_some(),
            );
            r.question = Some(Question {
                text: format!("{ask} Keep the change, or put the saved copy back?"),
                keep: "Keep the change",
                put_back: "Put the saved copy back",
            });
            return r;
        }
        let mut lines = vec![format!("The module holds {to}, confirmed by reading it again after the job.")];
        if let (Some(ask), Some(Choice::Keep)) = (ask, f.answered) {
            lines.push(format!("You chose to keep it after this note: {ask}"));
        }
        lines.push("The checks after the write passed. Writing is switched off again.".into());
        let mut lines = with_where(lines);
        lines.push("To undo it, put the saved copy back with one click.".into());
        return base(AssistEnd::Done, format!("Done. The car now has \"{to}\"."), lines, CarHolds::Intended, true, true, f.copies.is_some());
    }

    if holds == CarHolds::Original && !job_done {
        let how = if f.auto_put_back.as_ref().is_some_and(|p| p.ok) {
            "The change had reached the module, so the app put the saved copy back and checked it."
        } else if f.write.as_ref().is_some_and(|w| w.state == JobState::RolledBack) && f.wrote_to_car {
            "The change did not hold, so the saved copy was put back and checked."
        } else if f.wrote_to_car {
            "A write was sent, and the module holds its original value."
        } else {
            "No change was sent to the car."
        };
        let put_back = f.answered == Some(Choice::PutBack);
        return base(
            AssistEnd::LeftAsFound,
            if put_back { format!("Put back. The car holds \"{from}\" again.") } else { format!("Stopped. The car is left as found, \"{from}\".") },
            with_where(vec![
                format!("The module holds {from}, confirmed by reading it again after the job."),
                how.into(),
                if put_back { "You chose to put the saved copy back.".into() } else { stop_line(f) },
            ]),
            CarHolds::Original,
            true,
            false,
            false,
        );
    }
    if holds == CarHolds::Original && f.answered == Some(Choice::PutBack) {
        return base(
            AssistEnd::LeftAsFound,
            format!("Put back. The car holds \"{from}\" again."),
            with_where(vec![
                format!("The module holds {from}, confirmed by reading it again after the put-back."),
                "You chose to put the saved copy back.".into(),
            ]),
            CarHolds::Original,
            true,
            false,
            false,
        );
    }

    // Nothing was ever written to the module and no read after the job was needed: everything before the write only reads.
    if !f.wrote_to_car && matches!(holds, CarHolds::NotRead | CarHolds::Unreadable) {
        return base(
            AssistEnd::LeftAsFound,
            format!("Stopped. Nothing was sent to the car, so it is as it was (\"{}\").", if from.is_empty() { "unchanged" } else { from }),
            with_where(vec![
                stop_line(f),
                "Everything up to that point only read from the car, so it could not have changed. The module was not read again to confirm.".into(),
            ]),
            holds,
            false,
            false,
            false,
        );
    }

    let state = if job_done && holds == CarHolds::Original {
        "The job said it finished, but the module holds its original value. The two do not agree.".to_string()
    } else if job_done && holds == CarHolds::Intended && f.canary_only {
        format!("This run was only meant to test the write path, but the module holds {to}. Something sent the change.")
    } else if matches!(holds, CarHolds::Unreadable | CarHolds::NotRead) {
        "The app could not read the module after the job, so it cannot say what the module holds.".to_string()
    } else if holds == CarHolds::Intended {
        format!("The module holds {to}, but the job did not finish its checks, so this is not confirmed as good.")
    } else {
        "The module holds a value that is neither the saved one nor the intended one.".to_string()
    };
    let why = why_of(f.write.as_ref().or(f.review.as_ref()));
    let mut lines = vec![state];
    if let Some(p) = f.auto_put_back.as_ref().filter(|p| !p.ok) {
        lines.push(format!("The automatic put-back did not work: {}", p.message));
    }
    if let Some(p) = f.auto_recovery.as_ref().filter(|p| !p.ok) {
        lines.push(format!("The automatic recovery did not work: {}", p.message));
    }
    if !why.is_empty() {
        lines.push(format!("The job stopped: {why}"));
    }
    lines.push("If a write is still open, reconnect and press Start again: the app finishes putting the car back before it does anything else.".into());
    base(
        AssistEnd::NeedsAttention,
        "Needs your attention. Do not drive or code until the car is checked.".into(),
        with_where(lines),
        holds,
        false,
        holds == CarHolds::Intended,
        false,
    )
}
