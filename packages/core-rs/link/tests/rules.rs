//! Edges the generated scenarios do not land on exactly: limits at their boundary, what each reply must echo, and the accessors.

use opendiag_ceiling::Security;
use opendiag_link::js::{num_to_string, to_fixed1};
use opendiag_link::json::{parse, Json};
use opendiag_link::trust::{classify_address, impossible_reply, AddressClass};
use opendiag_link::*;
use std::cell::Cell;

fn spec() -> GrantSpec {
    GrantSpec { target: 0x40, dids: vec![DidSpec { did: 0x3000, len: 2, mask: vec![0x0f, 0], saved: vec![1, 2] }], security: Security::Seed, clear: None }
}

fn link(o: &ArmOptions) -> ArmedLink {
    arm(Transport::Simulator, &spec(), o, 0.0, 0.0).unwrap()
}

#[test]
fn the_accessors_say_what_the_link_is() {
    let l = link(&ArmOptions::default());
    assert_eq!((l.module(), l.simulated(), l.armed()), (0x40, true, true));
    assert_eq!(l.security(), Security::Seed);
    assert!(SafeLink::new(Transport::Simulator).simulated());
    assert!(!SafeLink::new(Transport::Real).simulated());
    assert!(!arm(Transport::Real, &spec(), &ArmOptions::default(), 0.0, 0.0).unwrap().simulated());
}

/// What the host is told when `reply` comes back for `req`.
fn matched(req: &[u8], reply: &[u8]) -> bool {
    let mut l = link(&ArmOptions { gap_ms: 0.0, ..ArmOptions::default() });
    let env = Env::at(1.0);
    assert!(matches!(l.submit(64.0, req, &env), Step::Send { .. }), "{req:02x?} must be sendable");
    matches!(l.after_send(Ok(reply.to_vec()), &env), Step::Finished(Outcome::Replied(_)))
}

#[test]
fn a_reply_must_echo_what_was_asked() {
    for (req, good, bad) in [
        (&[0x01, 0x42][..], &[0x41, 0x42][..], &[0x41, 0x43][..]),
        (&[0x02, 0x01], &[0x42, 0x01], &[0x42, 0x02]),
        (&[0x09, 0x02], &[0x49, 0x02], &[0x49, 0x04]),
        (&[0x22, 0x30, 0x00], &[0x62, 0x30, 0x00], &[0x62, 0x30, 0x01]),
        (&[0x22, 0x30, 0x00], &[0x62, 0x30, 0x00, 9], &[0x62, 0x31, 0x00]),
        (&[0x2e, 0x30, 0x00, 1, 2], &[0x6e, 0x30, 0x00], &[0x6e, 0x30]),
        (&[0x2e, 0x30, 0x00, 1, 2], &[0x6e, 0x30, 0x00, 0], &[0x6e, 0x31, 0x00]),
        (&[0x2e, 0x30, 0x00, 1, 2], &[0x6e, 0x30, 0x00], &[0x6e, 0x30, 0x01]),
        (&[0x10, 0x03], &[0x50, 0x03], &[0x50, 0x01]),
        (&[0x19, 0x02], &[0x59, 0x02], &[0x59, 0x03]),
        (&[0x19, 0x02, 0xff], &[0x59, 0x02], &[0x59, 0x03]),
        (&[0x27, 0x01], &[0x67, 0x01], &[0x67, 0x02]),
        (&[0x3e, 0x80], &[0x7e, 0x00], &[0x7e, 0x80]),
        (&[0x03], &[0x43], &[0x44]),
        (&[0x07], &[0x47, 0, 0], &[0x7f, 0x03, 0x11]),
        (&[0x07], &[0x7f, 0x07, 0x11], &[0x7f, 0x07]),
        // A request with no sub-function has nothing to echo.
        (&[0x19], &[0x59], &[]),
        (&[0x01], &[0x41], &[0x42]),
        (&[0x22, 0x30], &[0x62], &[0x63]),
    ] {
        assert!(matched(req, good), "{req:02x?} <- {good:02x?}");
        assert!(!matched(req, bad), "{req:02x?} <- {bad:02x?}");
    }
}

#[test]
fn block_and_module_limits_of_a_permission() {
    let arm_with = |s: &GrantSpec| arm(Transport::Simulator, s, &ArmOptions::default(), 0.0, 0.0).map(|_| ()).map_err(|e| e.message);
    let mut s = spec();
    s.dids[0].len = 65_535;
    assert!(arm_with(&s).is_ok(), "the longest block allowed");
    s.dids[0].len = 65_536;
    assert!(arm_with(&s).is_err());
    let mut s = spec();
    s.dids.push(s.dids[0].clone());
    assert!(arm_with(&s).is_err(), "a block twice");
    s.dids[1].did = 0x3001;
    assert!(arm_with(&s).is_ok());
    let clear = GrantSpec { target: 0x40, dids: vec![], security: Security::None, clear: Some(vec![]) };
    assert_eq!(
        arm_clear(Transport::Simulator, &clear, &ArmOptions::default(), 0.0, 0.0).unwrap_err().message,
        "Nothing to clear: the permission names no module."
    );
}

#[test]
fn a_sag_of_exactly_the_limit_keeps_writing_on() {
    let volts = Some(Volts { target: 18.0, min_volts: 11.5, sag_volts: 0.5 });
    let mut l = link(&ArmOptions { volts, ..ArmOptions::default() });
    let env = Env::at(1.0);
    for mv in [12_500u16, 12_000] {
        assert_eq!(l.tick(&env), Step::ReadBattery { target: 18.0 });
        let [h, lo] = mv.to_be_bytes();
        l.after_battery(Ok(vec![0x41, 0x42, h, lo]), &env);
        assert!(l.armed(), "{mv}");
    }
    l.tick(&env);
    l.after_battery(Ok(vec![0x41, 0x42, 0x2e, 0xdf]), &env); // 11.999 V
    assert!(!l.armed());
}

#[test]
fn a_tick_during_the_settle_wait_asks_to_come_back_only_when_there_is_work() {
    let settle = |volts: Option<Volts>, session: bool| {
        let mut l = link(&ArmOptions { volts, ..ArmOptions::default() });
        let env = Env::at(1.0);
        let run = |l: &mut ArmedLink, req: &[u8], reply: &[u8]| {
            let mut step = l.submit(64.0, req, &env);
            if matches!(step, Step::ReadBattery { .. }) {
                step = l.after_battery(Ok(vec![0x41, 0x42, 0x31, 0x38]), &env);
            }
            assert!(matches!(step, Step::Send { .. }), "{step:?}");
            l.after_send(Ok(reply.to_vec()), &env);
        };
        if session {
            run(&mut l, &[0x10, 0x03], &[0x50, 0x03]);
        }
        run(&mut l, &[0x2e, 0x30, 0x00, 1, 2], &[0x6e, 0x30, 0x00]);
        assert!(matches!(l.submit(64.0, &[0x22, 0x30, 0x00], &env), Step::Sleep { .. }));
        l.tick(&env)
    };
    let volts = Some(Volts { target: 18.0, min_volts: 11.5, sag_volts: 0.5 });
    assert_eq!(settle(None, false), Step::Finished(Outcome::Ticked));
    assert_eq!(settle(None, true), Step::Finished(Outcome::TickLater));
    assert_eq!(settle(volts, false), Step::Finished(Outcome::TickLater));
    // Disarmed: the battery is no longer watched, so nothing waits.
    let mut l = link(&ArmOptions { volts, ..ArmOptions::default() });
    let env = Env::at(1.0);
    l.submit(64.0, &[0x2e, 0x30, 0x00, 1, 2], &env);
    l.after_battery(Ok(vec![0x41, 0x42, 0x31, 0x38]), &env);
    l.after_send(Ok(vec![0x6e, 0x30, 0x00]), &env);
    l.disarm(DisarmCause::Owner, None, 1.0);
    assert!(matches!(l.submit(64.0, &[0x22, 0x30, 0x00], &env), Step::Sleep { .. }));
    assert_eq!(l.tick(&env), Step::Finished(Outcome::Ticked));
}

#[test]
fn an_old_takeover_guard_is_cleared_only_after_ten_seconds() {
    let now = Cell::new(1_000_000.0);
    let clock = || now.get();
    struct H<'a>(&'a Cell<f64>);
    impl LockHost for H<'_> {
        fn now(&self) -> f64 {
            self.0.get()
        }
        fn pid_alive(&self, _: f64) -> bool {
            false
        }
        fn clock_text(&self, _: f64) -> String {
            String::new()
        }
    }
    for (age, cleared) in [(9_999.0, false), (10_000.0, false), (10_001.0, true)] {
        let mut store = MemoryLeaseStorage::new(&clock);
        let file = "lock-CAR.lease";
        let stale = r#"{"schema":1,"car":"CAR","session":"somebody-else","pid":9,"started":1,"adapter":"a","beat":1,"expires":2}"#;
        assert!(store.create(file, stale));
        assert!(store.create(&format!("{file}.takeover"), &format!("{{\"at\":{}}}", now.get() - age)));
        let mut lock = CarLock::new(LockOptions::new("CAR", "a", 1.0, "session-mine"));
        assert!(matches!(lock.acquire(&mut store, &H(&now)), Err(LockError::Busy(_))));
        assert_eq!(store.read(&format!("{file}.takeover")).is_none(), cleared, "guard aged {age}");
    }
}

#[test]
fn number_text_at_the_switching_points() {
    for (x, s, f) in [
        (0.0, "0", "0.0"),
        (-0.0, "0", "0.0"),
        (1e21, "1e+21", "1e+21"),
        (1e20, "100000000000000000000", "100000000000000000000.0"),
        (1e-6, "0.000001", "0.0"),
        (1e-7, "1e-7", "0.0"),
        (-1.5, "-1.5", "-1.5"),
        (f64::INFINITY, "Infinity", "Infinity"),
        (f64::NEG_INFINITY, "-Infinity", "-Infinity"),
    ] {
        assert_eq!(num_to_string(x), s);
        assert_eq!(to_fixed1(x), f);
    }
    assert_eq!(num_to_string(f64::NAN), "NaN");
    assert_eq!(to_fixed1(f64::NAN), "NaN");
}

#[test]
fn json_nesting_has_a_limit() {
    let nest = |n: usize| "[".repeat(n) + &"]".repeat(n);
    assert!(parse(&nest(513)).is_some());
    assert!(parse(&nest(514)).is_none());
    let obj = |n: usize| "{\"a\":".repeat(n) + "1" + &"}".repeat(n);
    assert!(parse(&obj(512)).is_some());
    assert!(parse(&obj(513)).is_none());
    assert_eq!(parse(r#""a\/\b\f\n\r\t""#), Some(Json::str("a/\u{8}\u{c}\n\r\t")));
    assert_eq!(parse(r#""\ud83d\ude97 \ud800 \udc00 \ud800A""#), Some(Json::str("\u{1F697} \u{fffd} \u{fffd} \u{fffd}A")));
}

#[test]
fn surrogate_halves_join_only_in_pairs() {
    for (text, want) in
        [(r#""\ud800\u0041""#, "\u{fffd}A"), (r#""\u0041\udc00""#, "A\u{fffd}"), (r#""\ud800\n""#, "\u{fffd}\n"), (r#""\ud800u0041""#, "\u{fffd}u0041")]
    {
        assert_eq!(parse(text), Some(Json::str(want)), "{text}");
    }
}

#[test]
fn address_and_reply_edges() {
    for (h, c) in [
        ("::1", AddressClass::Loopback),
        ("fe80::1%en0", AddressClass::LinkLocal),
        ("1:2:3:4:5:6:7:8", AddressClass::Public),
        ("1:2:3:4:5:6:7", AddressClass::Invalid),
        ("12345::", AddressClass::Invalid),
        ("1:::2", AddressClass::Invalid),
        ("1::2::3", AddressClass::Invalid),
        ("g::1", AddressClass::Invalid),
        ("abcd", AddressClass::Invalid),
        ("1:2:3:4::5:6:7:8", AddressClass::Invalid),
        ("1:2:3:4::5:6:7", AddressClass::Public),
        ("::", AddressClass::Public),
        ("+1::", AddressClass::Invalid),
        (":::", AddressClass::Invalid),
        ("1", AddressClass::Invalid),
    ] {
        assert_eq!(classify_address(h), c, "{h}");
    }
    assert_eq!(impossible_reply(&[0x22], &[0x7f, 0x22]), Some("negative answer with no code"));
    assert_eq!(impossible_reply(&[0x22], &[0x7f, 0x22, 0x31]), None);
    assert_eq!(impossible_reply(&[0x22], &[0x7f, 0x22, 0x31, 0]), None);
}

struct Dead;
impl LockHost for Dead {
    fn now(&self) -> f64 {
        1.7e12
    }
    fn pid_alive(&self, _: f64) -> bool {
        true
    }
    fn clock_text(&self, _: f64) -> String {
        "00:00".into()
    }
}

/// The TypeScript reads a lease however deeply it nests, and never pushes a live holder out. Too deep for this parser is not "damaged".
#[test]
fn a_lease_nested_past_the_limit_is_never_taken_from_its_holder() {
    let clock = || 1.7e12;
    let mut store = MemoryLeaseStorage::new(&clock);
    let deep = "[".repeat(600) + &"]".repeat(600);
    let lease = format!(r#"{{"schema":1,"car":"WBA","session":"foreign-session","pid":99,"started":1,"adapter":"cable","beat":1,"expires":2,"x":{deep}}}"#);
    assert!(store.create("lock-WBA.lease", &lease));
    store.files[0].2 = 0.0; // long older than the lease time
    let mut lock = CarLock::new(LockOptions::new("WBA", "cable", 11.0, "session-mine"));
    assert!(matches!(lock.acquire(&mut store, &Dead), Err(LockError::Busy(_))));
    assert_eq!(store.read("lock-WBA.lease").as_deref(), Some(lease.as_str()));
}

/// A large lease file must not hang the window that reads it.
#[test]
fn a_long_string_is_read_in_one_pass() {
    let text = format!("\"{}\"", "a".repeat(1_000_000));
    let started = std::time::Instant::now();
    assert!(matches!(parse(&text), Some(Json::Str(s)) if s.len() == 1_000_000));
    assert!(started.elapsed().as_secs() < 5, "{:?}", started.elapsed());
}

#[test]
fn too_deep_counts_only_brackets_that_nest() {
    use opendiag_link::json::too_deep;
    let open = "[".repeat(513);
    assert!(too_deep(&open) && too_deep(&"{".repeat(513)) && too_deep(&format!(r#"["\\",{open}"#)));
    assert!(!too_deep(&"[".repeat(512)) && !too_deep(&"[]".repeat(600)) && !too_deep(&"{}".repeat(600)));
    assert!(!too_deep(&format!(r#""{open}""#)) && !too_deep(&format!(r#""\"{open}""#)));
    // Brackets inside a string count for nothing, however many there are and whatever comes before them.
    let many = "[".repeat(600);
    assert!(!too_deep(&format!(r#""a{many}""#)) && !too_deep(&format!(r#""\n{many}""#)));
    // And a string ends where it ends: what follows nests again.
    assert!(too_deep(&format!(r#"["a",{many}"#)));
}
