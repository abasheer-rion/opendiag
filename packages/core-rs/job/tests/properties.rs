//! Properties of the job engine and the assisted job under any host at all: every answer, in any order, thrown or not.

use opendiag_job::*;
use proptest::prelude::*;

mod support;
use support::{run_assist, run_job};

proptest! {
    #![proptest_config(ProptestConfig { cases: 20_000, failure_persistence: None, ..ProptestConfig::default() })]

    /// The engine ends, never calls a step after one failed, and never says done unless every step ran.
    #[test]
    fn the_engine_never_claims_more_than_happened(bytes in proptest::collection::vec(any::<u8>(), 0..160)) {
        run_job(&bytes);
    }

    /// No host gets "done", "passed" or a question about the change without a read after the job, or a good ending with a write still open.
    #[test]
    fn no_report_claims_the_change_without_a_read(bytes in proptest::collection::vec(any::<u8>(), 0..160)) {
        run_assist(&bytes);
    }
}

#[test]
fn a_second_job_is_refused_and_a_stray_reply_does_nothing() {
    let mut r = JobRunner::new();
    let stray = Reply { answer: Answer::Ok { detail: None }, now: 0.0, aborted: false };
    assert!(matches!(r.resume(stray), Step::Misuse));
    let spec = JobSpec { id: "j".into(), title: "t".into(), steps: Vec::new() };
    r.start(spec.clone(), Options::default()).unwrap();
    assert_eq!(r.start(spec, Options::default()).err(), Some(Busy));
}
