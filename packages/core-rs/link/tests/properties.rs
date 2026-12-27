//! Property tests: an unarmed link can never emit a write; expiry always disarms; no two holders of one lock.
//! `OPENDIAG_PROPTEST_CASES` raises the number of cases.

#[path = "support/drive.rs"]
mod drive;

use opendiag_link::{SafeLink, Transport};
use proptest::prelude::*;

fn cases() -> ProptestConfig {
    ProptestConfig {
        cases: std::env::var("OPENDIAG_PROPTEST_CASES").ok().and_then(|s| s.parse().ok()).unwrap_or(2000),
        failure_persistence: None,
        ..ProptestConfig::default()
    }
}

proptest! {
    #![proptest_config(cases())]

    #[test]
    fn an_unarmed_link_never_emits_a_write(target in prop_oneof![any::<f64>(), (0u32..70000).prop_map(f64::from)], data in prop::collection::vec(any::<u8>(), 0..12)) {
        let mut link = SafeLink::new(Transport::Real);
        match link.check(target, &data) {
            Ok(()) => {
                prop_assert!(matches!(data[0], 0x01 | 0x02 | 0x03 | 0x07 | 0x09 | 0x0a | 0x19 | 0x22 | 0x3e) || data == [0x10, 0x01]);
                prop_assert_eq!(link.refused(), 0);
            }
            Err(_) => prop_assert_eq!(link.refused(), 1),
        }
    }

    #[test]
    fn the_armed_link_holds_its_rules(data in prop::collection::vec(any::<u8>(), 0..600)) {
        drive::drive_link(&data);
    }

    #[test]
    fn one_lock_never_has_two_holders(data in prop::collection::vec(any::<u8>(), 0..400)) {
        drive::drive_lock(&data);
    }
}
