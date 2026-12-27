//! ISO-TP: any frames never panic the receiver; any payload survives segment then reassemble.
#![no_main]
use libfuzzer_sys::fuzz_target;
use opendiag_framing::isotp::{self, Feed, Reassembler};

fuzz_target!(|raw: &[u8]| {
    // Frames: a length byte (0..=11), then that many bytes.
    let mut r = Reassembler::new();
    let mut rest = raw;
    let mut now = 0u64;
    while let Some((&l, tail)) = rest.split_first() {
        let l = usize::from(l % 12).min(tail.len());
        let (frame, next) = tail.split_at(l);
        now += u64::from(frame.first().copied().unwrap_or(0));
        if let Ok(Feed::Payload(p)) = r.feed(frame, now) {
            assert!(!p.is_empty() && p.len() <= isotp::MAX_PAYLOAD);
            assert!(!r.receiving() || frame[0] >> 4 == 0 && p.is_empty());
        }
        let _ = isotp::parse_flow_control(frame);
        rest = next;
    }
    // Round trip.
    match isotp::segment(raw) {
        Ok(frames) => {
            assert_eq!(frames.len(), isotp::frame_count(raw.len()));
            let mut r = Reassembler::new();
            let mut out = None;
            for f in &frames {
                assert!(f.len() <= 8);
                if let Feed::Payload(p) = r.feed(f, 0).expect("own frames are accepted") {
                    out = Some(p);
                }
            }
            assert_eq!(out.as_deref(), Some(raw));
        }
        Err(_) => assert!(raw.is_empty() || raw.len() > isotp::MAX_PAYLOAD),
    }
});
