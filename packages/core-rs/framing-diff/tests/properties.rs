//! Property tests: round trips and "never panics on any bytes".
use opendiag_framing::isotp::{self, Feed, Reassembler};
use opendiag_framing::{doip, hsfz, uds};
use proptest::collection::vec;
use proptest::prelude::*;

fn bytes(max: usize) -> impl Strategy<Value = Vec<u8>> {
    vec(any::<u8>(), 0..=max)
}

/// Cut a stream at the given places.
fn chunks(all: &[u8], cuts: &[usize]) -> Vec<Vec<u8>> {
    let mut c: Vec<usize> = cuts.iter().map(|x| x % (all.len() + 1)).collect();
    c.sort_unstable();
    let mut prev = 0;
    let mut out = Vec::new();
    for x in c {
        out.push(all[prev..x].to_vec());
        prev = x;
    }
    out.push(all[prev..].to_vec());
    out
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 2000, ..ProptestConfig::default() })]

    #[test]
    fn isotp_round_trip(p in vec(any::<u8>(), 1..=isotp::MAX_PAYLOAD)) {
        let frames = isotp::segment(&p).unwrap();
        prop_assert_eq!(frames.len(), isotp::frame_count(p.len()));
        prop_assert!(frames.iter().all(|f| !f.is_empty() && f.len() <= 8));
        let mut r = Reassembler::new();
        let mut out = None;
        for (i, f) in frames.iter().enumerate() {
            match r.feed(f, i as u64).unwrap() {
                Feed::Payload(x) => { prop_assert_eq!(i, frames.len() - 1); out = Some(x); }
                Feed::SendFlowControl => prop_assert_eq!(i, 0),
                Feed::Nothing => prop_assert!(i > 0 && i < frames.len() - 1),
            }
        }
        prop_assert_eq!(out, Some(p));
        prop_assert!(!r.receiving());
    }

    #[test]
    fn isotp_takes_any_frames(frames in vec(bytes(12), 0..40), now in any::<u64>(), limit in any::<u64>()) {
        let mut r = Reassembler::new();
        for f in &frames {
            if let Ok(Feed::Payload(p)) = r.feed(f, now) {
                prop_assert!(p.len() <= isotp::MAX_PAYLOAD);
            }
            let _ = r.stalled(now, limit);
        }
        let _ = isotp::parse_flow_control(frames.first().map_or(&[][..], |f| f));
    }

    #[test]
    fn hsfz_round_trip_any_split(list in vec((any::<u16>(), bytes(300)), 0..6), cuts in vec(any::<usize>(), 0..12)) {
        let mut all = Vec::new();
        for (c, p) in &list { all.extend(hsfz::encode(*c, p).unwrap()); }
        let mut d = hsfz::Decoder::new();
        let mut got = Vec::new();
        for c in chunks(&all, &cuts) { got.extend(d.push(&c).unwrap().into_iter().map(|f| (f.control, f.payload))); }
        prop_assert_eq!(got, list);
        prop_assert_eq!(d.pending(), 0);
    }

    #[test]
    fn doip_round_trip_any_split(list in vec((any::<u16>(), bytes(300)), 0..6), cuts in vec(any::<usize>(), 0..12)) {
        let mut all = Vec::new();
        for (t, p) in &list { all.extend(doip::encode(*t, p).unwrap()); }
        let mut d = doip::Decoder::new();
        let mut got = Vec::new();
        for c in chunks(&all, &cuts) { got.extend(d.push(&c).unwrap().into_iter().map(|f| (f.kind, f.payload))); }
        prop_assert_eq!(got, list);
        prop_assert_eq!(d.pending(), 0);
    }

    #[test]
    fn diag_payloads_round_trip(s in any::<u16>(), t in any::<u16>(), u in vec(any::<u8>(), 1..200)) {
        let h = hsfz::diag_frame(s as u8, t as u8, &u).unwrap();
        let p = hsfz::parse_diag_payload(&h[hsfz::HEADER_LEN..]).unwrap();
        prop_assert_eq!((p.source, p.target, p.uds), (s as u8, t as u8, &u[..]));
        let d = doip::diag_message(s, t, &u).unwrap();
        let p = doip::parse_diag_message(&d[doip::HEADER_LEN..]).unwrap();
        prop_assert_eq!((p.source, p.target, p.uds), (s, t, &u[..]));
    }

    #[test]
    fn decoders_take_any_bytes(stream in bytes(600), cuts in vec(any::<usize>(), 0..8)) {
        let (mut h, mut d) = (hsfz::Decoder::new(), doip::Decoder::new());
        for c in chunks(&stream, &cuts) {
            let _ = h.push(&c);
            let _ = d.push(&c);
        }
        let _ = hsfz::parse_diag_payload(&stream);
        let _ = doip::parse_diag_message(&stream);
    }

    #[test]
    fn uds_takes_any_bytes(req in bytes(12), resp in bytes(12), sid in any::<u8>()) {
        let a = uds::answers(&req, &resp);
        if a { prop_assert!(!req.is_empty() && !resp.is_empty()); }
        if let Ok(body) = uds::expect_positive(sid, &resp) { prop_assert_eq!(body.len() + 1, resp.len()); }
        let _ = uds::is_response_pending(&resp);
    }
}
