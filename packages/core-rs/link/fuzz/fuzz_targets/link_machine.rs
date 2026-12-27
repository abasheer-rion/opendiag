//! Arbitrary bytes drive the armed link, the lock and the address and lease readers; the safety properties are asserted after every step.
#![no_main]

#[path = "../../tests/support/drive.rs"]
mod drive;

use libfuzzer_sys::fuzz_target;

fuzz_target!(|data: &[u8]| {
    drive::drive_link(data);
    drive::drive_lock(data);
    let text = String::from_utf8_lossy(data);
    let _ = opendiag_link::json::parse(&text);
    let _ = opendiag_link::lock::parse_lease(&text);
    let _ = opendiag_link::trust::classify_address(&text);
    let _ = opendiag_link::js::string_to_number(&text);
});
