//! Any bytes as a backup file: no panic, and what `parse` accepts adds up. Opening is tried only with a cheap key setting.
#![no_main]
use libfuzzer_sys::fuzz_target;
use opendiag_backup::archive::{open, parse, peek, OpenOptions};

fuzz_target!(|data: &[u8]| {
    let parsed = parse(data);
    assert_eq!(peek(data).is_ok(), parsed.is_ok());
    if let Ok(p) = parsed {
        assert_eq!(p.head.len() + p.ct.len() + p.tag.len(), data.len());
        assert_eq!(p.tag.len(), 16);
        assert_eq!((p.salt.len(), p.iv.len()), (16, 12));
        if p.log_n <= 2 {
            // Nothing the fuzzer makes can carry a valid tag for this fixed fake passphrase unless it starts from a seed that has one.
            let _ = open(data, "fake-test-passphrase not a secret", OpenOptions { min_log_n: 1 });
        }
    }
});
