//! Boundary values, error wording and the handle surface.
use opendiag_framing::api::{Framing, Handle};
use opendiag_framing::isotp::{self, Feed, Reassembler, SendStep};
use opendiag_framing::{doip, hsfz, uds, FramingError as E};

#[test]
fn segment_boundaries() {
    assert_eq!(isotp::segment(&[]), Err(E::EmptyPayload));
    assert_eq!(isotp::segment(&[9; 7]).unwrap(), vec![[vec![7], vec![9; 7]].concat()]);
    let eight = isotp::segment(&[9; 8]).unwrap();
    assert_eq!(eight, vec![vec![0x10, 8, 9, 9, 9, 9, 9, 9], vec![0x21, 9, 9]]);
    let max = isotp::segment(&[1; 4095]).unwrap();
    assert_eq!((max.len(), max[0][0], max[0][1]), (586, 0x1f, 0xff));
    assert_eq!((max[15][0], max[16][0], max[17][0]), (0x2f, 0x20, 0x21));
    assert_eq!(isotp::segment(&[0; 4096]), Err(E::PayloadTooLong));
    assert_eq!(isotp::frame_count(7), 1);
    assert_eq!(isotp::frame_count(8), 2);
    assert_eq!(isotp::frame_count(13), 2);
    assert_eq!(isotp::frame_count(14), 3);
    assert_eq!(isotp::cf_range(1, 20), (6, 13));
    assert_eq!(isotp::cf_range(2, 20), (13, 20));
    assert_eq!(isotp::cf_range(2, 19), (13, 19));
    assert_eq!(isotp::cf_take(8, 20, 6), 7);
    assert_eq!(isotp::cf_take(8, 9, 6), 3);
    assert_eq!(isotp::cf_take(3, 20, 6), 2);
    assert_eq!(isotp::cf_take(0, 20, 6), 0);
    assert_eq!(isotp::flow_control(0xf3), [0x30, 0, 0xf3]);
    assert_eq!((isotp::MAX_PAYLOAD, isotp::N_CR_MS), (4095, 1000));
}

#[test]
fn reassembly_state() {
    let mut r = Reassembler::new();
    assert!(!r.receiving() && !r.stalled(u64::MAX, 0));
    assert_eq!(r.feed(&[0x10, 8, 1, 2, 3, 4, 5, 6], 100), Ok(Feed::SendFlowControl));
    assert!(r.receiving());
    assert!(!r.stalled(1100, isotp::N_CR_MS));
    assert!(r.stalled(1101, isotp::N_CR_MS));
    assert!(!r.stalled(0, 0), "a clock that went back is not a stall");
    assert_eq!(r.feed(&[0x22, 7, 8], 200), Err(E::SequenceError { expected: 1, got: 2 }));
    assert!(!r.receiving());
    assert_eq!(r.feed(&[0x21, 7, 8], 200), Err(E::ConsecutiveWithoutFirst));
    assert_eq!(r.feed(&[], 0), Err(E::OutOfRange { index: 0, length: 0 }));
    r.feed(&[0x10, 8, 1, 2, 3, 4, 5, 6], 0).unwrap();
    r.abort();
    assert!(!r.receiving());
    assert_eq!(Reassembler::default().feed(&[0x01, 5], 0), Ok(Feed::Payload(vec![5])));
    assert_eq!(Reassembler::default().feed(&[0x10, 8, 1, 2, 3, 4, 5], 0), Err(E::FirstFrameShort));
    assert_eq!(Reassembler::default().feed(&[0x10, 7], 0), Err(E::FirstFrameTooSmall(7)));
    assert_eq!(Reassembler::default().feed(&[0x10], 0), Err(E::OutOfRange { index: 1, length: 1 }));
    assert_eq!(Reassembler::default().feed(&[0x00, 5], 0), Err(E::BadSingleFrameLength));
    assert_eq!(Reassembler::default().feed(&[0x02, 5], 0), Err(E::BadSingleFrameLength));
}

#[test]
fn sequence_error_words_expected_one_as_the_typescript_does() {
    let mut r = Reassembler::new();
    r.feed(&[0x10, 30, 1, 2, 3, 4, 5, 6], 0).unwrap();
    r.feed(&[0x21, 0, 0, 0, 0, 0, 0, 0], 0).unwrap();
    assert_eq!(r.feed(&[0x25, 0], 0), Err(E::SequenceError { expected: 1, got: 5 }));
}

#[test]
fn send_steps() {
    let fc = isotp::parse_flow_control(&[0x31, 0, 0]).unwrap();
    assert_eq!(isotp::next_send_step(&fc, 5, 9, 10), Ok(SendStep::Wait));
    assert_eq!(isotp::next_send_step(&fc, 5, 10, 10), Err(E::TooManyWaits(10)));
    assert_eq!(isotp::next_send_step(&fc, 5, u32::MAX, u32::MAX), Err(E::TooManyWaits(u32::MAX)));
}

#[test]
fn stream_limits() {
    let head = |len: u32| [&len.to_be_bytes()[..], &[0, 1]].concat();
    assert_eq!(hsfz::Decoder::new().push(&head(0x10000)), Ok(vec![]));
    assert_eq!(hsfz::Decoder::new().push(&head(0x10001)), Err(E::ImplausibleHsfzLength(0x10001)));
    let dh = |len: u32| [&[2, 0xfd, 0x80, 0x01][..], &len.to_be_bytes()].concat();
    assert_eq!(doip::Decoder::new().push(&dh(0x10_0000)), Ok(vec![]));
    assert_eq!(doip::Decoder::new().push(&dh(0x10_0001)), Err(E::ImplausibleDoipLength(0x10_0001)));
    assert_eq!((hsfz::MAX_PAYLOAD, doip::MAX_PAYLOAD), (65536, 1_048_576));
    let mut d = hsfz::Decoder::new();
    assert_eq!(d.push(&[0, 0, 0]), Ok(vec![]));
    assert_eq!(d.pending(), 3);
    let mut d = doip::Decoder::new();
    let good = doip::encode(1, &[1]).unwrap();
    assert!(d.push(&[good.clone(), vec![0; 8]].concat()).is_err());
    assert_eq!(d.pending(), 8, "the good frame is consumed, the bad header stays");
    assert!(d.push(&[]).is_err());
}

#[test]
fn constants_and_builders() {
    assert_eq!((hsfz::HSFZ_PORT, hsfz::DEFAULT_TESTER, doip::DOIP_PORT, doip::VERSION), (6801, 0xf4, 13400, 2));
    assert_eq!([hsfz::CTRL_DIAG, hsfz::CTRL_ACK, hsfz::CTRL_IDENT, hsfz::CTRL_ALIVE_CHECK], [1, 2, 0x11, 0x12]);
    assert_eq!(
        [doip::TYPE_ROUTING_ACTIVATION_REQ, doip::TYPE_ROUTING_ACTIVATION_RES, doip::TYPE_DIAG_MESSAGE, doip::TYPE_DIAG_ACK, doip::TYPE_DIAG_NACK],
        [5, 6, 0x8001, 0x8002, 0x8003]
    );
    assert_eq!(uds::SID_SESSION_CONTROL, 0x10);
    assert_eq!(uds::SID_ECU_RESET, 0x11);
    assert_eq!(uds::SID_CLEAR_DTC, 0x14);
    assert_eq!(uds::SID_READ_DTC, 0x19);
    assert_eq!(uds::SID_READ_DID, 0x22);
    assert_eq!(uds::SID_SECURITY_ACCESS, 0x27);
    assert_eq!(uds::SID_WRITE_DID, 0x2e);
    assert_eq!(uds::SID_ROUTINE, 0x31);
    assert_eq!(uds::SID_TESTER_PRESENT, 0x3e);
    assert_eq!(uds::clear_dtc(0x123456), [0x14, 0x12, 0x34, 0x56]);
}

#[test]
fn error_codes_classes_and_wording() {
    let all = [
        E::EmptyPayload,
        E::PayloadTooLong,
        E::NotFlowControl,
        E::ReservedFlowStatus(3),
        E::Overflow,
        E::TooManyWaits(10),
        E::BadSingleFrameLength,
        E::FirstFrameTooSmall(7),
        E::FirstFrameShort,
        E::ConsecutiveWithoutFirst,
        E::SequenceError { expected: 1, got: 2 },
        E::OutOfRange { index: 1, length: 1 },
        E::ShortHsfzPayload,
        E::ImplausibleHsfzLength(1),
        E::ShortDoipPayload,
        E::BadDoipHeader,
        E::ImplausibleDoipLength(1),
        E::NegativeResponse { sid: 0x22, nrc: 0x31 },
        E::UnexpectedResponse { sid: 0x22, first: None },
        E::PayloadTooLarge,
        E::BadHandle,
    ];
    for (i, e) in all.iter().enumerate() {
        assert_eq!(usize::from(e.code()), i + 1);
        assert!(!e.to_string().is_empty());
    }
    assert_eq!(E::PayloadTooLarge.to_string(), "payload longer than the 32-bit length field");
    assert_eq!(E::BadHandle.to_string(), "no such handle");
    assert_eq!(E::OutOfRange { index: 0, length: 0 }.class(), "RangeError");
    assert_eq!(E::BadHandle.class(), "Error");
}

#[test]
fn handles() {
    let mut f = Framing::new();
    assert_eq!(f.isotp_segment(&[1]), Ok(vec![vec![1, 1]]));
    let a = f.isotp_new();
    let b = f.isotp_new();
    assert_ne!(a, b);
    assert_eq!(f.isotp_feed(a, &[0x10, 8, 1, 2, 3, 4, 5, 6], 10), Ok(Feed::SendFlowControl));
    assert_eq!(f.isotp_stalled(a, 2000, 1000), Ok(true));
    assert_eq!(f.isotp_stalled(b, 2000, 1000), Ok(false), "handles do not share state");
    assert_eq!(f.isotp_abort(a), Ok(()));
    assert_eq!(f.isotp_stalled(a, 2000, 1000), Ok(false));
    assert_eq!(f.isotp_free(a), Ok(()));
    assert_eq!(f.isotp_free(a), Err(E::BadHandle));
    assert_eq!(f.isotp_free(Handle(99)), Err(E::BadHandle));
    assert_eq!(f.isotp_feed(a, &[1, 1], 0), Err(E::BadHandle));
    assert_eq!(f.isotp_abort(a), Err(E::BadHandle));
    assert_eq!(f.isotp_new(), a, "a freed number is used again");

    let h = f.hsfz_new();
    assert_eq!(f.hsfz_push(h, &hsfz::encode(1, &[2]).unwrap()).unwrap()[0].payload, vec![2]);
    assert_eq!(f.hsfz_free(h), Ok(()));
    assert_eq!(f.hsfz_push(h, &[]), Err(E::BadHandle));
    assert_eq!(f.hsfz_free(h), Err(E::BadHandle));
    let d = f.doip_new();
    assert_eq!(f.doip_push(d, &doip::encode(1, &[3]).unwrap()).unwrap()[0].payload, vec![3]);
    assert_eq!(f.doip_free(d), Ok(()));
    assert_eq!(f.doip_push(d, &[]), Err(E::BadHandle));
    assert_eq!(f.doip_free(d), Err(E::BadHandle));
}
