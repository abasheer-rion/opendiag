//! Kani proofs for the framing arithmetic. Run: `cargo kani -p opendiag-framing-proofs`. Empty in every other build.
//! Proved for every input in the stated range: the segment and length arithmetic, and no panic in the parsers up to the stated sizes.
//! Not proved: the byte-moving loops of `segment` and the decoders on long inputs (property tests, fuzzing), and equality with TypeScript.
#![forbid(unsafe_code)]

#[cfg(not(kani))]
use opendiag_framing as _; // used only by the proofs, which exist only under Kani

#[cfg(kani)]
mod proofs {
    use opendiag_framing::isotp::{self, CF_DATA, FF_DATA, MAX_PAYLOAD, SF_MAX};
    use opendiag_framing::{doip, hsfz, uds};

    /// For every multi-frame length and every consecutive frame of it: the chunks start where the one before ended,
    /// hold 1 to 7 bytes, stay inside the payload, and the last one ends exactly at the end.
    #[kani::proof]
    fn segment_arithmetic() {
        let n: usize = kani::any();
        kani::assume(n > SF_MAX && n <= MAX_PAYLOAD);
        let count = isotp::frame_count(n);
        assert!(count >= 2 && count <= 586);
        let i: usize = kani::any();
        kani::assume(i >= 1 && i < count);
        let (start, end) = isotp::cf_range(i, n);
        assert!(start < end && end <= n && end - start <= CF_DATA);
        if i == 1 {
            assert!(start == FF_DATA);
        } else {
            assert!(isotp::cf_range(i - 1, n).1 == start);
        }
        assert!((end == n) == (i == count - 1));
        assert!(isotp::sequence_number(i) == (i % 16) as u8);
        kani::cover!(i > 16, "the sequence number has wrapped");
        kani::cover!(end - start < CF_DATA, "a short last frame");
    }

    /// The receiver never copies past the message or past the frame, and makes progress whenever the frame holds data.
    #[kani::proof]
    fn receive_arithmetic() {
        let frame_len: usize = kani::any();
        let len: usize = kani::any();
        let got: usize = kani::any();
        kani::assume(frame_len >= 1 && len <= MAX_PAYLOAD && got < len);
        let take = isotp::cf_take(frame_len, len, got);
        assert!(got + take <= len);
        assert!(1 + take <= frame_len);
        assert!(take <= CF_DATA);
        assert!((take == 0) == (frame_len == 1));
        kani::cover!(got + take == len, "the message completes");
    }

    #[kani::proof]
    fn separation_time_is_bounded() {
        let raw: u8 = kani::any();
        let ms = isotp::decode_st_min(raw);
        assert!(ms >= 0.0 && ms <= 127.0);
    }

    /// Any frame of up to 8 bytes through the flow control parser: no panic. The receiver itself is not proved (property tests, fuzzing).
    #[kani::proof]
    #[kani::unwind(4)]
    fn flow_control_never_panics() {
        let b: [u8; 8] = kani::any();
        let l: usize = kani::any();
        kani::assume(l <= 8);
        let r = isotp::parse_flow_control(&b[..l]);
        kani::cover!(r.is_ok(), "a flow control frame parses");
    }

    #[kani::proof]
    fn diag_parsers_never_panic() {
        let b: [u8; 8] = kani::any();
        let l: usize = kani::any();
        kani::assume(l <= 8);
        if let Ok(p) = hsfz::parse_diag_payload(&b[..l]) {
            assert!(p.uds.len() == l - 2);
        }
        if let Ok(p) = doip::parse_diag_message(&b[..l]) {
            assert!(p.uds.len() == l - 4);
        }
    }

    #[kani::proof]
    #[kani::unwind(10)]
    fn uds_checks_never_panic() {
        let q: [u8; 5] = kani::any();
        let r: [u8; 5] = kani::any();
        let ql: usize = kani::any();
        let rl: usize = kani::any();
        kani::assume(ql <= 5 && rl <= 5);
        let a = uds::answers(&q[..ql], &r[..rl]);
        let _ = uds::is_response_pending(&r[..rl]);
        let sid: u8 = kani::any();
        if let Ok(body) = uds::expect_positive(sid, &r[..rl]) {
            assert!(body.len() == rl - 1);
        }
        kani::cover!(a, "something answers");
    }
}
