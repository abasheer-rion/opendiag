//! Property tests for the grant builders (`ceiling_check`, `Spec`, `OwnedGrant`). Test code only.
//! Number of cases per property: env `PROP_CASES`, default 20000.
#![forbid(unsafe_code)]

use opendiag_ceiling::{ceiling_check, Security, Spec, SpecError};
use proptest::prelude::*;

fn cfg() -> ProptestConfig {
    let cases = std::env::var("PROP_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(20_000);
    ProptestConfig { cases, failure_persistence: None, ..ProptestConfig::default() }
}

fn security() -> impl Strategy<Value = Security> {
    prop::sample::select(vec![Security::None, Security::Seed, Security::SimKey])
}

/// A saved copy, an intended copy of the same length and a proposed value of the same length.
fn triple() -> impl Strategy<Value = (Vec<u8>, Vec<u8>, Vec<u8>)> {
    (1usize..8).prop_flat_map(|n| {
        (
            prop::collection::vec(any::<u8>(), n),
            prop::collection::vec(prop::sample::select(vec![0u8, 1, 0x80, 0xff]), n),
            prop::collection::vec(prop::sample::select(vec![0u8, 1, 0x80, 0x10, 0xff]), n),
        )
            .prop_map(|(s, change, flip)| {
                let i: Vec<u8> = s.iter().zip(&change).map(|(a, b)| a ^ b).collect();
                let v: Vec<u8> = s.iter().zip(&flip).map(|(a, b)| a ^ b).collect();
                (s, i, v)
            })
    })
}

fn write(did: u16, value: &[u8]) -> Vec<u8> {
    let mut f = vec![0x2e, (did >> 8) as u8, did as u8];
    f.extend_from_slice(value);
    f
}

proptest! {
    #![proptest_config(cfg())]

    #[test]
    fn a_change_grant_passes_a_write_only_when_every_changed_bit_was_asked_for((s, i, v) in triple(), did in any::<u16>(), target in any::<u16>(), sec in security(), now in 0.0f64..2000.0) {
        let g = Spec::change(target, &[(did, &s)], &[(did, &i)], sec).unwrap().arm(1000.0);
        let allowed = s.iter().zip(&i).zip(&v).all(|((s, i), v)| (v ^ s) & !(s ^ i) == 0);
        prop_assert_eq!(ceiling_check(Some(&g), target as f64, &write(did, &v), now).is_accept(), allowed && now < 1000.0);
        prop_assert!(!ceiling_check(None, target as f64, &write(did, &v), now).is_accept());
    }

    #[test]
    fn a_restore_grant_passes_the_saved_copy_and_nothing_else((s, i, v) in triple(), did in any::<u16>(), target in any::<u16>()) {
        let g = Spec::change(target, &[(did, &s)], &[(did, &i)], Security::None).unwrap().restore().arm(1000.0);
        prop_assert_eq!(ceiling_check(Some(&g), target as f64, &write(did, &v), 1.0).is_accept(), v == s);
    }

    #[test]
    fn a_clear_grant_names_only_listed_unblocked_whole_addresses(targets in prop::collection::vec(prop_oneof![(0u32..70).prop_map(f64::from), prop::sample::select(vec![-1.0, 1.5, 65536.0, f64::NAN, -0.0])], 0..6), blocked in 0u16..70, ask in 0u16..70) {
        let whole = |t: &f64| *t >= 0.0 && *t <= 65535.0 && t.fract() == 0.0;
        match Spec::clear(&targets, &mut |a| a == blocked) {
            Ok(spec) => {
                prop_assert!(!targets.is_empty() && targets.iter().all(whole) && !targets.contains(&f64::from(blocked)));
                let g = spec.arm(1000.0);
                let listed = targets.contains(&f64::from(ask));
                prop_assert_eq!(ceiling_check(Some(&g), ask as f64, &[0x14, 0xff, 0xff, 0xff], 1.0).is_accept(), listed);
                // Clearing opens no session and writes nothing.
                prop_assert!(!ceiling_check(Some(&g), ask as f64, &[0x10, 0x03], 1.0).is_accept());
            }
            Err(e) => prop_assert!(e == SpecError::NoModule || targets.iter().any(|t| !whole(t) || *t == f64::from(blocked))),
        }
    }
}
