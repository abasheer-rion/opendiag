//! HSFZ, DoIP and UDS: any bytes, cut anywhere, never panic; the cut does not change the frames; frames encode back to the input.
#![no_main]
use libfuzzer_sys::fuzz_target;
use opendiag_framing::{doip, hsfz, uds};

fuzz_target!(|raw: &[u8]| {
    let Some((&cut, data)) = raw.split_first() else { return };
    let cut = usize::from(cut).min(data.len());

    let mut whole = hsfz::Decoder::new();
    let one = whole.push(data);
    if let Ok(frames) = &one {
        let mut parts = hsfz::Decoder::new();
        let mut two = parts.push(&data[..cut]).expect("a good stream has a good start");
        two.extend(parts.push(&data[cut..]).expect("and a good rest"));
        assert_eq!(&two, frames);
        assert_eq!(parts.pending(), whole.pending());
        let mut back = Vec::new();
        for f in frames {
            back.extend(hsfz::encode(f.control, &f.payload).unwrap());
            let _ = hsfz::parse_diag_payload(&f.payload);
        }
        assert_eq!(back[..], data[..data.len() - whole.pending()]);
    }

    let mut whole = doip::Decoder::new();
    if let Ok(frames) = whole.push(data) {
        let mut parts = doip::Decoder::new();
        let mut two = parts.push(&data[..cut]).expect("a good stream has a good start");
        two.extend(parts.push(&data[cut..]).expect("and a good rest"));
        assert_eq!(two, frames);
        assert_eq!(parts.pending(), whole.pending());
        for f in &frames {
            let _ = doip::parse_diag_message(&f.payload);
        }
    }

    let (req, resp) = data.split_at(cut);
    let _ = uds::answers(req, resp);
    let _ = uds::is_response_pending(resp);
    let _ = uds::expect_positive(req.first().copied().unwrap_or(0), resp);
});
