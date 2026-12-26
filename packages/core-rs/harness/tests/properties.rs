//! Property tests for the Rust ceiling (docs/design/rust-core.md section 6.1). Test code only.
//!
//! Number of cases per property: env `PROP_CASES`, default 20000. The spike report states the number used.
#![forbid(unsafe_code)]

use opendiag_ceiling::{decide, frame_class, is_never_on_wire, Decision, DidGrant, Frame, Grant, Mode, Reason, Security};
use proptest::prelude::*;

#[derive(Clone, Debug)]
struct DidData {
    did: u16,
    len: usize,
    mask: Vec<u8>,
    saved: Vec<u8>,
}

#[derive(Clone, Debug)]
struct GrantData {
    target: u16,
    security: Security,
    clear: Option<Vec<u16>>,
    expires_at: f64,
    dids: Vec<DidData>,
}

#[derive(Clone, Debug)]
enum ModeData {
    Safe,
    Armed(GrantData, f64),
}

fn cases() -> u32 {
    std::env::var("PROP_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(20_000)
}

fn cfg() -> ProptestConfig {
    ProptestConfig { cases: cases(), failure_persistence: None, ..ProptestConfig::default() }
}

/// Any f64, with the awkward ones (NaN, infinities, minus zero, whole numbers near the edges) weighted up.
fn any_num() -> impl Strategy<Value = f64> {
    prop_oneof![
        3 => any::<f64>(),
        2 => prop::sample::select(vec![0.0, -0.0, 1.0, 0.5, -1.0, 65535.0, 65536.0, 1000.0, 999.0, 1001.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY, 18.0, 19.0, 64.0]),
        2 => (0u32..70000).prop_map(|n| n as f64),
    ]
}

fn any_bytes() -> impl Strategy<Value = Vec<u8>> {
    prop_oneof![
        3 => prop::collection::vec(any::<u8>(), 0..64),
        3 => (any::<u8>(), prop::collection::vec(prop::sample::select(vec![0u8, 1, 2, 3, 0x80, 0xff, 0x12, 0x34, 0xff]), 0..8)).prop_map(|(h, mut t)| { t.insert(0, h); t }),
    ]
}

fn any_did() -> impl Strategy<Value = DidData> {
    (prop::sample::select(vec![0x1234u16, 0x0100, 0x00ff, 0xf190, 0x0000]), 0usize..6).prop_flat_map(|(did, len)| {
        (prop::collection::vec(any::<u8>(), len), prop::collection::vec(any::<u8>(), len), 0usize..3).prop_map(move |(mask, saved, skew)| DidData {
            did,
            len: if skew == 0 { len + 1 } else { len },
            mask,
            saved,
        })
    })
}

fn any_grant() -> impl Strategy<Value = GrantData> {
    grant_with(0..4)
}

fn grant_with(count: std::ops::Range<usize>) -> impl Strategy<Value = GrantData> {
    (
        prop::sample::select(vec![0x12u16, 0x13, 0x00, 0xffff, 0x40]),
        prop::sample::select(vec![Security::None, Security::Seed, Security::SimKey]),
        prop::option::of(prop::collection::vec(prop::sample::select(vec![0x12u16, 0x13, 0x40, 0x00, 0xffff]), 0..4)),
        any_num(),
        prop::collection::vec(any_did(), count),
    )
        .prop_map(|(target, security, clear, expires_at, mut dids)| {
            // A grant is a map: one entry per identifier.
            dids.sort_by_key(|d| d.did);
            dids.dedup_by_key(|d| d.did);
            GrantData { target, security, clear, expires_at, dids }
        })
}

fn any_mode() -> impl Strategy<Value = ModeData> {
    prop_oneof![1 => Just(ModeData::Safe), 4 => (any_grant(), any_num()).prop_map(|(g, n)| ModeData::Armed(g, n))]
}

fn run(target: f64, data: &[u8], m: &ModeData) -> Decision {
    match m {
        ModeData::Safe => decide(Frame { target, data }, &Mode::Safe),
        ModeData::Armed(g, now) => {
            let dids: Vec<DidGrant<'_>> = g.dids.iter().map(|d| DidGrant { did: d.did, len: d.len, mask: &d.mask, saved: &d.saved }).collect();
            let grant = Grant { target: g.target, dids: &dids, security: g.security, clear: g.clear.as_deref(), expires_at: g.expires_at };
            decide(Frame { target, data }, &Mode::Armed { grant, now: *now })
        }
    }
}

const FORBIDDEN_SERVICES: [u8; 16] = [0x34, 0x35, 0x36, 0x37, 0x38, 0x3d, 0x31, 0x11, 0x28, 0x83, 0x85, 0x87, 0x2f, 0x23, 0x2a, 0x2a];

proptest! {
    #![proptest_config(cfg())]

    /// decide is total: no input makes it panic, it is a pure function, and its sentence can always be written.
    #[test]
    fn total_pure_and_sentence(target in any_num(), data in any_bytes(), m in any_mode()) {
        let a = run(target, &data, &m);
        let b = run(target, &data, &m);
        prop_assert_eq!(a, b);
        if let Decision::Refuse(r) = a {
            let mut s = String::new();
            r.write_plain(&mut s).unwrap();
            prop_assert!(!s.is_empty());
            prop_assert!(Reason::from_code(r.reason.code()) == Some(r.reason));
        }
        let _ = frame_class(&data).to_string();
    }

    /// 6.1 (1): no frame in a forbidden service is ever accepted, in any mode, for any grant.
    #[test]
    fn forbidden_services_never_accepted(sid in prop::sample::select(FORBIDDEN_SERVICES.to_vec()), rest in prop::collection::vec(any::<u8>(), 0..40), target in any_num(), m in any_mode()) {
        let mut data = vec![sid];
        data.extend(rest);
        prop_assert!(!run(target, &data, &m).is_accept());
    }

    /// 6.1 (2): 0x10 with any sub-function other than 0x01 and 0x03 is never accepted, and neither is 0x10 of the wrong length.
    #[test]
    fn only_default_and_extended_sessions(sub in any::<u8>(), rest in prop::collection::vec(any::<u8>(), 0..6), target in any_num(), m in any_mode()) {
        let mut data = vec![0x10, sub];
        data.extend(rest);
        if sub != 0x01 && sub != 0x03 || data.len() != 2 {
            prop_assert!(!run(target, &data, &m).is_accept());
        }
        prop_assert!(!run(target, &[0x10, 0x02], &m).is_accept());
    }

    /// 6.1 (3): with no grant only the looking services, a keep-alive and 0x10 0x01 are accepted.
    #[test]
    fn safe_mode_only_looks(target in any_num(), data in any_bytes()) {
        let accepted = run(target, &data, &ModeData::Safe).is_accept();
        let looking = matches!(data.first(), Some(0x01 | 0x02 | 0x03 | 0x07 | 0x09 | 0x0a | 0x19 | 0x22));
        let keep = data.len() == 2 && data[0] == 0x3e && (data[1] == 0 || data[1] == 0x80);
        let session = data == [0x10, 0x01];
        let target_ok = (0.0..=65535.0).contains(&target) && target.fract() == 0.0;
        prop_assert_eq!(accepted, target_ok && (looking || keep || session));
    }

    /// 6.1 (4): a grant for one module never passes a session, security, write or clear frame for another.
    #[test]
    fn grant_is_for_one_module(g in any_grant(), now in any_num(), data in any_bytes(), target in 0u32..70000) {
        let target = target as f64;
        let sid = data.first().copied();
        let m = ModeData::Armed(g.clone(), now);
        if matches!(sid, Some(0x10 | 0x27 | 0x2e)) && target != g.target as f64 {
            // Not for a frame that is refused anyway for another reason: it must simply not be accepted. 0x10 0x01 never needs a grant.
            if data != [0x10, 0x01] {
                prop_assert!(!run(target, &data, &m).is_accept());
            }
        }
        if sid == Some(0x14) {
            let listed = g.clear.as_ref().map(|c| c.iter().any(|&t| t as f64 == target)).unwrap_or(false);
            if !listed {
                prop_assert!(!run(target, &data, &m).is_accept());
            }
        }
    }

    /// 6.1 (5): at or after the expiry time (or a clock that is not a number) nothing that writes, clears, opens the extended session or touches security passes.
    #[test]
    fn nothing_changes_the_car_after_expiry(g in any_grant(), data in any_bytes(), target in 0u32..70000, late in prop::sample::select(vec![0.0f64, 1.0, 1e9, f64::INFINITY])) {
        let now = if late == 0.0 { f64::NAN } else { g.expires_at + late };
        let now = if g.expires_at.is_nan() || now.partial_cmp(&g.expires_at).is_none_or(|o| o.is_lt()) { f64::NAN } else { now };
        let m = ModeData::Armed(g, now);
        if matches!(data.first(), Some(0x2e | 0x14 | 0x27)) || data.starts_with(&[0x10, 0x03]) {
            prop_assert!(!run(target as f64, &data, &m).is_accept());
        }
    }

    /// 6.1 (6): a write passes only if the length equals the listed length and every changed bit is inside the mask.
    #[test]
    fn write_needs_length_and_mask(g in grant_with(1..4), did_pick in any::<prop::sample::Index>(), flips in prop::collection::vec(any::<u8>(), 0..6), extra in 0usize..3, drop in 0usize..3) {
        let e = g.dids[did_pick.index(g.dids.len())].clone();
        let mut value = e.saved.clone();
        for (i, f) in flips.iter().enumerate() {
            if i < value.len() { value[i] ^= f; }
        }
        value.extend(std::iter::repeat_n(0u8, extra));
        for _ in 0..drop { value.pop(); }
        let mut data = vec![0x2e, (e.did >> 8) as u8, e.did as u8];
        data.extend(&value);
        let m = ModeData::Armed(GrantData { clear: None, expires_at: 1000.0, ..g.clone() }, 10.0);
        let ok = run(g.target as f64, &data, &m).is_accept();
        let shapes_ok = data.len() >= 4 && value.len() == e.len && e.saved.len() == e.len && e.mask.len() == e.len;
        let bits_ok = shapes_ok && value.iter().zip(&e.saved).zip(&e.mask).all(|((v, s), m)| (v ^ s) & !m == 0);
        prop_assert_eq!(ok, bits_ok);
    }

    /// 6.1 (7): a clear passes only for a listed module and the all-codes group, never for 0xFFFF33.
    #[test]
    fn clear_only_all_codes_for_listed_module(g in any_grant(), target in 0u32..70000, b in any::<[u8; 3]>(), len in 0usize..7) {
        let mut data = vec![0x14, b[0], b[1], b[2]];
        data.resize(len.max(1), 0xff);
        let m = ModeData::Armed(GrantData { expires_at: 1000.0, ..g.clone() }, 10.0);
        let ok = run(target as f64, &data, &m).is_accept();
        if ok {
            prop_assert!(data.len() == 4 && data[1..] == [0xff, 0xff, 0xff]);
            prop_assert!(g.clear.as_ref().unwrap().contains(&(target as u16)));
        }
        let emissions = vec![0x14, 0xff, 0xff, 0x33];
        prop_assert!(!run(target as f64, &emissions, &m).is_accept());
    }

    /// An unlock key (0x27 with an even sub-function) is accepted only on a simulator grant; a seed request only when the grant allows seeds.
    #[test]
    fn keys_only_for_simulator(g in any_grant(), now in 0u32..2000, sub in any::<u8>(), rest in prop::collection::vec(any::<u8>(), 0..8)) {
        let mut data = vec![0x27, sub];
        data.extend(rest);
        let m = ModeData::Armed(g.clone(), now as f64);
        if run(g.target as f64, &data, &m).is_accept() {
            prop_assert!(sub == 1 || sub == 2);
            if sub == 2 { prop_assert!(g.security == Security::SimKey); }
            if sub == 1 { prop_assert!(g.security != Security::None && data.len() == 2); }
            prop_assert!(g.clear.is_none());
        }
    }

    /// Every frame whose class is on the never-on-the-wire list is refused, in any mode.
    #[test]
    fn never_on_wire_classes_are_refused(target in any_num(), data in any_bytes(), m in any_mode()) {
        if is_never_on_wire(frame_class(&data)) {
            prop_assert!(!run(target, &data, &m).is_accept());
        }
    }

    /// The edge, built from frames that are fully valid: a write, a clear and an extended-session request pass just before the expiry time,
    /// and are refused at the expiry time, after it, with a clock that is not a number, and for any other module.
    #[test]
    fn valid_frames_flip_at_expiry(g in grant_with(1..4), did_pick in any::<prop::sample::Index>(), late in prop::sample::select(vec![0.0f64, 1.0, 1e6]), nan_clock in any::<bool>()) {
        // Make every block well formed (length agrees with the saved copy and the mask, and is not empty).
        let dids: Vec<DidData> = g.dids.iter().map(|d| {
            let mut saved = d.saved.clone();
            if saved.is_empty() { saved.push(7); }
            let mut mask = d.mask.clone();
            mask.resize(saved.len(), 0);
            DidData { did: d.did, len: saved.len(), mask, saved }
        }).collect();
        let g = GrantData { expires_at: 1000.0, dids, ..g };
        let e = g.dids[did_pick.index(g.dids.len())].clone();
        let write: Vec<u8> = [vec![0x2e, (e.did >> 8) as u8, e.did as u8], e.saved.clone()].concat();
        let clear_frame = vec![0x14, 0xff, 0xff, 0xff];
        let session = vec![0x10, 0x03];
        let early = 999.0;
        let after = if nan_clock { f64::NAN } else { g.expires_at + late };
        let other = if g.target == 0x77 { 0x78 } else { 0x77 } as f64;
        // a write grant (no clear list) takes the write and the session; a clear grant takes the clear
        let w = GrantData { clear: None, ..g.clone() };
        let c = GrantData { clear: Some(vec![g.target, 0x40]), ..g.clone() };
        for (grant, frame) in [(&w, &write), (&w, &session), (&c, &clear_frame)] {
            let m = |now: f64| ModeData::Armed(grant.clone(), now);
            prop_assert!(run(g.target as f64, frame, &m(early)).is_accept());
            prop_assert!(!run(g.target as f64, frame, &m(after)).is_accept());
            prop_assert!(!run(other, frame, &m(early)).is_accept());
        }
    }
}
