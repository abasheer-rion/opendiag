//! Any host at all against both machines: they must end, and never claim more than the reads showed.
#![no_main]

use libfuzzer_sys::fuzz_target;

#[path = "../../tests/support/mod.rs"]
mod support;

fuzz_target!(|data: &[u8]| {
    let Some((&which, rest)) = data.split_first() else { return };
    if which % 2 == 0 {
        support::run_job(rest);
    } else {
        support::run_assist(rest);
    }
});
