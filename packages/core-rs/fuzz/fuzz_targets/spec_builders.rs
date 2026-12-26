//! Target 3: the grant builders. Never panic; a built change grant passes a write only for bits that were asked to change, a restore grant only
//! for the saved copy, a clear grant only for listed modules that are not blocked.
#![no_main]
use libfuzzer_sys::fuzz_target;
use opendiag_ceiling::{ceiling_check, Security, Spec};

fuzz_target!(|raw: &[u8]| {
    let [sec, n, a, b, blocked, rest @ ..] = raw else { return };
    let security = match sec % 3 {
        0 => Security::None,
        1 => Security::Seed,
        _ => Security::SimKey,
    };
    let n = (*n as usize % 8).min(rest.len() / 3);
    let (saved, rest) = rest.split_at(n);
    let (intended, rest) = rest.split_at(n);
    let (value, frame) = rest.split_at(n);
    let did = u16::from_be_bytes([*a, *b]);
    let spec = Spec::change(0x12, &[(did, saved)], &[(did, intended)], security).expect("same lengths");
    let mut write = vec![0x2e, *a, *b];
    write.extend_from_slice(value);
    let allowed = n > 0 && saved.iter().zip(intended).zip(value).all(|((s, i), v)| (v ^ s) & !(s ^ i) == 0);
    let g = spec.clone().arm(1000.0);
    assert_eq!(ceiling_check(Some(&g), 18.0, &write, 1.0).is_accept(), allowed, "change grant");
    let back = spec.restore().arm(1000.0);
    assert_eq!(ceiling_check(Some(&back), 18.0, &write, 1.0).is_accept(), n > 0 && value == saved, "restore grant");
    // Any frame against both, and against a clear grant built from the leftover bytes.
    let _ = ceiling_check(Some(&g), 18.0, frame, 1.0);
    let targets: Vec<f64> = value.iter().map(|&t| f64::from(t)).collect();
    if let Ok(c) = Spec::clear(&targets, &mut |x| x == u16::from(*blocked)) {
        assert!(!targets.contains(&f64::from(*blocked)), "a blocked module was armed");
        let c = c.arm(1000.0);
        let ask = frame.first().copied().unwrap_or(0);
        assert_eq!(ceiling_check(Some(&c), f64::from(ask), &[0x14, 0xff, 0xff, 0xff], 1.0).is_accept(), value.contains(&ask), "clear grant");
        assert!(!ceiling_check(Some(&c), f64::from(ask), &write, 1.0).is_accept(), "a clear grant writes");
    }
});
