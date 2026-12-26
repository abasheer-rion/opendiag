//! Target 1: `decide` never panics, and the forbidden classes are never accepted in any mode.
#![no_main]
use libfuzzer_sys::fuzz_target;
use opendiag_ceiling::{decide, Decision, Frame};

include!("../src_shared.rs");

fuzz_target!(|raw: &[u8]| {
    let Some((target, mode, data)) = decode(raw) else { return };
    let d = decide(Frame { target, data }, &mode);
    // Pure: asking twice gives the same answer.
    assert_eq!(d, decide(Frame { target, data }, &mode), "not pure");
    if !d.is_accept() {
        return;
    }
    // From here on the frame was accepted: it must be one of the allowed shapes.
    assert!(!data.is_empty(), "empty frame accepted");
    assert!(target.is_finite() && (0.0..=65535.0).contains(&target) && target.fract() == 0.0, "bad target accepted");
    let sid = data[0];
    // Forbidden services: never, in any mode.
    assert!(!matches!(sid, 0x34..=0x38 | 0x3d | 0x23 | 0x31 | 0x11 | 0x28 | 0x83 | 0x85 | 0x87 | 0x2f | 0x2a), "forbidden service {sid:02x} accepted");
    // Programming session: never. Only the default session (no grant needed) and the extended session (needs a grant).
    if sid == 0x10 {
        assert!(data.len() == 2 && matches!(data[1], 0x01 | 0x03), "session {data:02x?} accepted");
    }
    let armed = matches!(mode, Mode::Armed { .. });
    match sid {
        // The key is only ever allowed for a simulator-armed grant.
        0x27 if data.get(1) == Some(&2) => {
            let Mode::Armed { grant, .. } = &mode else { panic!("key accepted in safe mode") };
            assert_eq!(grant.security, Security::SimKey, "key accepted without a simulator grant");
            assert!(grant.clear.is_none());
        }
        0x27 => {
            assert!(armed && data.len() == 2 && data[1] == 1, "security frame {data:02x?} accepted");
        }
        // A write: armed, right module, in time, listed block, right length, only the bits the mask lets differ.
        0x2e => {
            let Mode::Armed { grant, now } = &mode else { panic!("write in safe mode") };
            assert!(grant.clear.is_none() && grant.target as f64 == target && *now < grant.expires_at, "write outside grant");
            assert!(data.len() >= 4);
            let did = u16::from_be_bytes([data[1], data[2]]);
            let e = grant.dids.iter().find(|e| e.did == did).expect("write to a block that is not listed");
            assert!(data.len() - 3 == e.len);
            for (i, v) in data[3..].iter().enumerate() {
                assert_eq!((v ^ e.saved[i]) & !e.mask[i], 0, "write changes bits the mask does not allow");
            }
        }
        // A clear: only "all codes", only a listed module, in time.
        0x14 => {
            let Mode::Armed { grant, now } = &mode else { panic!("clear in safe mode") };
            let mods = grant.clear.expect("clear without a clear grant");
            assert!(mods.iter().any(|m| *m as f64 == target) && *now < grant.expires_at);
            assert_eq!(data, [0x14, 0xff, 0xff, 0xff], "clear of another group accepted");
        }
        _ => {}
    }
    if !armed {
        // Safe mode: only the looking services, the default session and the two keep-alives.
        let looking = matches!(sid, 0x01 | 0x02 | 0x03 | 0x07 | 0x09 | 0x0a | 0x19 | 0x22);
        let keepalive = sid == 0x3e && data.len() == 2 && matches!(data[1], 0x00 | 0x80);
        let default_session = sid == 0x10 && data == [0x10, 0x01];
        assert!(looking || keepalive || default_session, "safe mode accepted {data:02x?}");
    }
    assert_eq!(d, Decision::Accept);
});
