//! The one known limit: how deep the reader goes. The TypeScript reads further, so this cannot be in the replayed scenarios.

use opendiag_vault::js::{parse, MAX_DEPTH};

#[test]
fn nesting_is_read_to_the_limit_and_refused_past_it() {
    for (open, leaf, close) in [("[", "1", "]"), ("{\"a\":", "1", "}")] {
        let nest = |n: usize| format!("{}{leaf}{}", open.repeat(n), close.repeat(n));
        assert!(parse(&nest(MAX_DEPTH)).is_some(), "{open} at the limit");
        assert!(parse(&nest(MAX_DEPTH + 1)).is_none(), "{open} past the limit");
    }
}
