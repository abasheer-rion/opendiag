//! Model-checked (Kani): for every file content and every length up to [`MODEL_LEN`], `layout` does not panic or overflow, and an accepted
//! layout is inside the file and adds up. The two length fields are free 32-bit numbers, so every size a file can claim is covered.

use crate::layout::{be32, layout, LayoutError, FIXED, MAX_META, TAG};

const MODEL_LEN: usize = FIXED + 4 + TAG + 24;

#[kani::proof]
fn accepted_sizes_stay_inside_the_file_and_add_up() {
    let buf: [u8; MODEL_LEN] = kani::any();
    let len: usize = kani::any();
    kani::assume(len <= MODEL_LEN);
    let b = &buf[..len];
    if let Ok(l) = layout(b) {
        let m = be32(b, 40) as usize;
        let c = be32(b, FIXED + m) as usize;
        assert!(l.total == len);
        assert!(l.head_end == FIXED + m + 4);
        assert!(l.ct_end == l.head_end + c);
        assert!(l.ct_end + TAG == l.total);
        assert!(m <= MAX_META);
    }
    kani::cover!(layout(b).is_ok(), "an accepted file exists");
    kani::cover!(layout(b) == Err(LayoutError::ExtraBytes), "extra bytes are reachable");
    kani::cover!(layout(b) == Err(LayoutError::CutShort), "a cut file is reachable");
}
