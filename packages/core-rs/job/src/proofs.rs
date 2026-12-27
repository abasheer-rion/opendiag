//! Kani proofs (`cargo kani -p opendiag-job`). Compiled to nothing otherwise.
//!
//! Proved on the two decisions that are plain values, not on the machines (those grow lists and text, which Kani cannot bound
//! usefully; the property tests and the fuzzer drive the whole machines).

use crate::engine::{stopped_state, JobState};
use crate::report::AssistEnd;
use crate::run::report_tone;
use crate::tracker::Tone;

/// A job that stopped early never reads as done; after a write it never reads as untouched, and a failed put-back is never "rolled back".
#[kani::proof]
fn a_stopped_job_never_claims_more_than_happened() {
    let (wrote, rolled_back, all_undone): (bool, bool, bool) = (kani::any(), kani::any(), kani::any());
    let undos: usize = kani::any();
    let s = stopped_state(wrote, undos, rolled_back, all_undone);
    kani::cover!(s == JobState::RolledBack);
    assert!(s != JobState::Done);
    assert!((s == JobState::Aborted) == !wrote);
    if wrote && undos > 0 && !all_undone {
        assert!(s == JobState::RollbackFailed);
    }
    if wrote && undos == 0 && !rolled_back {
        assert!(s == JobState::Changed);
    }
}

/// "Needs attention" and "did not start" are never green or yellow.
#[kani::proof]
fn a_bad_ending_is_never_green() {
    let end = match kani::any::<u8>() % 7 {
        0 => AssistEnd::Refused,
        1 => AssistEnd::Done,
        2 => AssistEnd::CanaryPassed,
        3 => AssistEnd::NeedsAnswer,
        4 => AssistEnd::LeftAsFound,
        5 => AssistEnd::Recovered,
        _ => AssistEnd::NeedsAttention,
    };
    let tone = report_tone(end);
    kani::cover!(tone == Tone::Ok);
    if matches!(end, AssistEnd::Refused | AssistEnd::NeedsAttention) {
        assert!(tone == Tone::Failed);
    }
}
