//! Target 2: `decide` agrees with the table-driven oracle (accept or refuse, and the reason) for every input.
#![no_main]
use libfuzzer_sys::fuzz_target;
use opendiag_ceiling::{decide, Decision, Frame};
use opendiag_oracle::oracle;

include!("../src_shared.rs");

fuzz_target!(|raw: &[u8]| {
    let Some((target, mode, data)) = decode(raw) else { return };
    let d = decide(Frame { target, data }, &mode);
    let o = oracle(Frame { target, data }, &mode);
    match (d, o) {
        (Decision::Accept, Ok(())) => {}
        (Decision::Refuse(r), Err(want)) => assert_eq!(r.reason, want, "different reason for {data:02x?}"),
        (d, o) => panic!("decide {:?} but oracle {o:?} for target {target} data {data:02x?}", d.reason()),
    }
});
