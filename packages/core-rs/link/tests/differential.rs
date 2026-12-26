//! Replays the scenarios `packages/core/test/rs-link-record.ts` took from the TypeScript and requires the same answers, byte for byte: every step the
//! host is asked for, every screen update and journal line, every status, every lease file and every sentence.
//!
//! The committed corpus is `testdata/scenarios.jsonl` (the TypeScript test regenerates it and fails if it has drifted). A larger one can
//! be replayed with `OPENDIAG_LINK_CORPUS=/path/to/file cargo test -p opendiag-link --test differential`.

use opendiag_ceiling::Security;
use opendiag_link::js::{clock_hhmm_utc, num_to_string, string_to_number, to_fixed1};
use opendiag_link::json::{parse, stringify, Json};
use opendiag_link::trust::{address_refusal, classify_address, identity_mismatch, impossible_reply, pick_interface, AddressPolicy, Iface, IfacePick};
use opendiag_link::*;
use serde_json::Value;
use std::cell::{Cell, RefCell};
use std::io::BufRead;

fn num(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().unwrap(),
        Value::String(s) => string_to_number(s),
        other => panic!("not a number: {other}"),
    }
}

fn opt_num(v: &Value) -> Option<f64> {
    (!v.is_null()).then(|| num(v))
}

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_else(|| panic!("not text: {v}"))
}

fn unhex(s: &str) -> Vec<u8> {
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect()
}

fn hexs(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn num_json(x: f64) -> Json {
    Json::Num(x)
}

fn status_text(s: &Status) -> String {
    let mut items = vec![
        ("state", Json::str(s.state.as_str())),
        ("scope", Json::str(s.scope.as_str())),
        ("target", num_json(f64::from(s.target))),
        ("remainingMs", num_json(s.remaining_ms)),
    ];
    if let Some(c) = s.cause {
        items.push(("cause", Json::str(c.as_str())));
    }
    if let Some(p) = &s.plain {
        items.push(("plain", Json::str(p)));
    }
    items.push(("writes", num_json(s.writes as f64)));
    items.push(("refused", num_json(s.refused as f64)));
    items.push(("keepAliveMisses", num_json(s.keep_alive_misses as f64)));
    stringify(&Json::obj(items))
}

fn events(link: &mut ArmedLink) -> Vec<String> {
    link.drain_events()
        .iter()
        .map(|e| match e {
            Event::Changed(s) => format!("C {}", status_text(s)),
            Event::Log(name, data) => format!("L {name} {}", stringify(data)),
        })
        .collect()
}

fn env_of(v: &Value) -> Env {
    let drift = match &v["drift"] {
        Value::Null => Drift::None,
        Value::Bool(false) => Drift::Threw,
        Value::String(s) => Drift::Said(s.clone()),
        other => panic!("drift {other}"),
    };
    Env { now: num(&v["now"]), drift, health: num(&v["health"]) }
}

fn spec_of(v: &Value) -> GrantSpec {
    GrantSpec {
        target: num(&v["target"]) as u16,
        security: match text(&v["security"]) {
            "none" => Security::None,
            "seed" => Security::Seed,
            "sim-key" => Security::SimKey,
            other => panic!("security {other}"),
        },
        dids: v["dids"]
            .as_array()
            .unwrap()
            .iter()
            .map(|d| DidSpec { did: num(&d["did"]) as u16, len: num(&d["len"]) as usize, mask: unhex(text(&d["mask"])), saved: unhex(text(&d["saved"])) })
            .collect(),
        clear: v["clear"].as_array().map(|a| a.iter().map(|x| num(x) as u16).collect()),
    }
}

fn step_json(step: &Step) -> Value {
    match step {
        Step::Sleep { ms } => serde_json::json!({ "sleep": num_value(*ms) }),
        Step::ReadBattery { target } => serde_json::json!({ "raw": [num_value(*target), "0142"] }),
        Step::SendKeepAlive { target } => serde_json::json!({ "raw": [f64::from(*target), "3e00"] }),
        Step::Send { target, data } => serde_json::json!({ "raw": [num_value(*target), hexs(data)] }),
        Step::Finished(o) => match o {
            Outcome::Replied(r) => serde_json::json!({ "done": format!("ok {}", hexs(r)) }),
            Outcome::Disarmed(d) => serde_json::json!({ "done": format!("Disarmed {} {}", d.why.as_str(), d.message()) }),
            Outcome::Mismatch(m) => serde_json::json!({ "done": format!("ReplyMismatch  {m}") }),
            Outcome::RawFailed => serde_json::json!({ "done": "raw-failed" }),
            Outcome::Ticked => serde_json::json!({ "idle": true }),
            Outcome::TickLater => panic!("the recorder never ticks during a settle wait"),
        },
        Step::Misuse => panic!("the replay called out of order"),
    }
}

fn num_value(x: f64) -> Value {
    if x.is_nan() {
        "NaN".into()
    } else if x.is_infinite() {
        if x > 0.0 { "Infinity" } else { "-Infinity" }.into()
    } else if x == 0.0 && x.is_sign_negative() {
        "-0".into()
    } else {
        x.into()
    }
}

/// Numbers compare as numbers (the recorder writes 5, we may hold 5.0).
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| same(p, q)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| same(v, w))),
        _ => a == b,
    }
}

fn link_scenario(s: &Value, at: &str) -> usize {
    let init = &s["init"];
    let o = &init["opts"];
    let env = env_of(&init["env"]);
    let mut opts = ArmOptions {
        ttl_ms: opt_num(&o["ttl"]),
        restore_ttl_ms: opt_num(&o["restore"]),
        volts: o["volts"].as_object().map(|v| Volts { target: num(&v["target"]), min_volts: num(&v["min"]), sag_volts: num(&v["sag"]) }),
        require: match o["kind"].as_str() {
            Some("simulator") => Some(Require::Simulator),
            Some("adapter") => Some(Require::Adapter),
            _ => None,
        },
        health: o["health"].as_bool().unwrap(),
        ..ArmOptions::default()
    };
    if let Some(g) = opt_num(&o["gap"]) {
        opts.gap_ms = g;
    }
    let transport = if init["sim"].as_bool().unwrap() { Transport::Simulator } else { Transport::Real };
    let spec = spec_of(&init["spec"]);
    let build = match text(&init["mode"]) {
        "change" => arm,
        "clear" => arm_clear,
        _ => arm_restore,
    };
    let built = build(transport, &spec, &opts, env.now, env.health);
    if let Some(e) = s.get("error") {
        let got = built.expect_err(at);
        let kind = match got.kind {
            ErrKind::Error => "Error",
            ErrKind::RangeError => "RangeError",
        };
        assert_eq!((kind, got.message), (text(&e[0]), text(&e[1])), "{at}");
        return 1;
    }
    let mut link = built.unwrap_or_else(|e| panic!("{at}: refused to arm: {}", e.message));
    let first: Vec<String> = s["first"]["events"].as_array().unwrap().iter().map(|e| text(e).to_string()).collect();
    assert_eq!(events(&mut link), first, "{at} first");
    let mut status = text(&s["first"]["status"]).to_string();
    assert_eq!(status_text(&link.status(env.now)), status, "{at} first status");
    assert_eq!(link.simulated(), s["first"]["sim"].as_bool().unwrap(), "{at}");

    let mut pending: Option<Step> = None;
    let ops = s["ops"].as_array().unwrap();
    for (i, op) in ops.iter().enumerate() {
        let at = format!("{at} op {i} {}", op["op"]);
        let env = env_of(&op["env"]);
        let step = match text(&op["op"]) {
            "disarm" => {
                let cause = [
                    DisarmCause::Expired,
                    DisarmCause::Refused,
                    DisarmCause::Owner,
                    DisarmCause::Cancelled,
                    DisarmCause::Drift,
                    DisarmCause::Keepalive,
                    DisarmCause::Health,
                    DisarmCause::Battery,
                    DisarmCause::Ended,
                ]
                .into_iter()
                .find(|c| c.as_str() == text(&op["cause"]))
                .unwrap();
                link.disarm(cause, op["plain"].as_str(), env.now);
                None
            }
            "end" => {
                link.end(env.now);
                None
            }
            // A tick beside a frame in flight never asks the host for anything.
            "tick" if pending.is_some() => {
                assert_eq!(link.tick(&env), Step::Finished(Outcome::Ticked), "{at}");
                None
            }
            "tick" => Some(link.tick(&env)),
            "submit" => Some(link.submit(num(&op["target"]), &unhex(text(&op["data"])), &env)),
            "slept" => {
                assert!(matches!(pending.take(), Some(Step::Sleep { .. })), "{at}");
                Some(link.after_sleep(&env))
            }
            "reply" => {
                let raw: Raw = op["reply"].as_str().map(unhex).ok_or(());
                Some(match pending.take().unwrap_or_else(|| panic!("{at}: nothing pending")) {
                    Step::ReadBattery { .. } => link.after_battery(raw, &env),
                    Step::SendKeepAlive { .. } => link.after_keepalive(raw, &env),
                    Step::Send { .. } => link.after_send(raw, &env),
                    other => panic!("{at}: reply to {other:?}"),
                })
            }
            other => panic!("{at}: op {other}"),
        };
        if let Some(step) = step {
            pending = match step {
                Step::Finished(_) => None,
                ref s => Some(s.clone()),
            };
            assert!(same(&step_json(&step), &op["step"]), "{at}: step {} but TypeScript {}", step_json(&step), op["step"]);
        }
        let want: Vec<&str> = op["events"].as_array().unwrap().iter().map(text).collect();
        assert_eq!(events(&mut link), want, "{at} events");
        if let Some(s) = op["status"].as_str() {
            status = s.to_string();
        }
        assert_eq!(status_text(&link.status(env.now)), status, "{at} status");
        assert_eq!(link.armed(), status.starts_with("{\"state\":\"armed\""), "{at}");
    }
    ops.len()
}

fn safe_scenario(s: &Value, at: &str) -> usize {
    let mut link = SafeLink::new(Transport::Real);
    let ops = s["ops"].as_array().unwrap();
    for (i, op) in ops.iter().enumerate() {
        let data = unhex(text(&op["data"]));
        let got = link.check(num(&op["target"]), &data);
        assert_eq!(got.is_ok(), !op["sent"].is_null(), "{at} {i}");
        assert_eq!(got.err().map(|b| b.message), op["error"].as_str().map(String::from), "{at} {i}");
        assert_eq!(link.refused() as f64, num(&op["refused"]), "{at} {i}");
    }
    ops.len()
}

struct Host<'a> {
    now: &'a Cell<f64>,
    alive: &'a RefCell<Vec<f64>>,
}

impl LockHost for Host<'_> {
    fn now(&self) -> f64 {
        self.now.get()
    }
    fn pid_alive(&self, pid: f64) -> bool {
        self.alive.borrow().contains(&pid)
    }
    fn clock_text(&self, ms: f64) -> String {
        clock_hhmm_utc(ms)
    }
}

/// The memory storage, plus the recorder's "another window gets there just before the create".
struct Racing<'a, 'b> {
    mem: &'a mut MemoryLeaseStorage<'b>,
    race: &'a mut Option<(String, String)>,
}

impl LeaseStorage for Racing<'_, '_> {
    fn create(&mut self, name: &str, text: &str) -> bool {
        if let Some((n, t)) = self.race.take() {
            self.mem.replace(&n, &t);
        }
        self.mem.create(name, text)
    }
    fn read(&self, name: &str) -> Option<String> {
        self.mem.read(name)
    }
    fn replace(&mut self, name: &str, text: &str) {
        self.mem.replace(name, text)
    }
    fn remove(&mut self, name: &str) {
        self.mem.remove(name)
    }
    fn age_ms(&self, name: &str) -> Option<f64> {
        self.mem.age_ms(name)
    }
}

fn view_text(v: &LockView) -> String {
    stringify(&Json::obj(vec![("state", Json::str(v.state.as_str())), ("message", Json::str(&v.message))]))
}

fn lock_scenario(s: &Value, at: &str) -> usize {
    let now = Cell::new(num(&s["now"]));
    let alive = RefCell::new(vec![11.0, 12.0, 13.0]);
    let clock = || now.get();
    let mut mem = MemoryLeaseStorage::new(&clock);
    let host = Host { now: &now, alive: &alive };
    let mut race = None;
    let car = text(&s["car"]);
    let mut windows: Vec<CarLock> = s["windows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|w| {
            let mut o = LockOptions::new(car, text(&w["adapter"]), num(&w["pid"]), text(&w["session"]));
            o.boot = opt_num(&w["boot"]);
            if let Some(t) = opt_num(&s["ttl"]) {
                o.ttl_ms = t;
            }
            if let Some(k) = opt_num(&s["skew"]) {
                o.skew_ms = k;
            }
            CarLock::new(o)
        })
        .collect();
    assert_eq!(windows[0].file(), text(&s["file"]), "{at}");
    let mut files: Value = Value::Array(Vec::new());
    let ops = s["ops"].as_array().unwrap();
    for (n, op) in ops.iter().enumerate() {
        let at = format!("{at} op {n} {}", op["op"]);
        let i = op["i"].as_u64().unwrap_or(0) as usize;
        let mut store = Racing { mem: &mut mem, race: &mut race };
        let done = |r: Result<Option<String>, LockError>| -> Value {
            match r {
                Ok(v) => serde_json::json!({ "ok": v }),
                Err(LockError::Busy(v)) => serde_json::json!({ "err": ["LockBusy", v.message, view_text(&v)] }),
                Err(LockError::Lost(m)) => serde_json::json!({ "err": ["LockLost", m, null] }),
                Err(LockError::TypeError) => serde_json::json!({ "err": ["TypeError", "", null] }),
            }
        };
        let json_of = |x: Json| Some(stringify(&x));
        let result = match text(&op["op"]) {
            "acquire" => {
                done(windows[i].acquire(&mut store, &host).map(|from| json_of(Json::obj(from.iter().map(|f| ("tookOverFrom", Json::str(f))).collect()))))
            }
            "release" => {
                windows[i].release(&mut store);
                done(Ok(None))
            }
            "releaseAll" => {
                windows[i].release_all(&mut store);
                done(Ok(None))
            }
            "beat" => done(windows[i].beat(&mut store, &host).map(|()| None)),
            "assertHeld" => done(windows[i].assert_held(&store).map(|()| None)),
            "view" => done(windows[i].view(&store, &host).map(|v| Some(view_text(&v)))),
            "time" => {
                now.set(num(&op["now"]));
                Value::Null
            }
            "alive" => {
                let pid = num(&op["pid"]);
                let mut a = alive.borrow_mut();
                a.retain(|&p| p != pid);
                if op["on"].as_bool().unwrap() {
                    a.push(pid);
                }
                Value::Null
            }
            "put" => {
                store.replace(text(&op["name"]), text(&op["text"]));
                Value::Null
            }
            "rm" => {
                store.remove(text(&op["name"]));
                Value::Null
            }
            "race" => {
                *store.race = Some((text(&op["name"]).to_string(), text(&op["text"]).to_string()));
                Value::Null
            }
            other => panic!("{at}: op {other}"),
        };
        assert!(same(&result, &op["result"]), "{at}: result {result} but TypeScript {}", op["result"]);
        if let Some(f) = op.get("files") {
            files = f.clone();
        }
        let got = Value::Array(mem.files.iter().map(|(k, t, at)| serde_json::json!([k, t, num_value(*at)])).collect());
        assert!(same(&got, &files), "{at}: files {got} but TypeScript {files}");
        let logs: Vec<String> =
            windows.iter_mut().enumerate().flat_map(|(w, l)| l.drain_log().into_iter().map(move |(e, d)| format!("{w} {e} {}", stringify(&d)))).collect();
        assert_eq!(logs, op["logs"].as_array().unwrap().iter().map(text).collect::<Vec<_>>(), "{at} logs");
        let held: Vec<bool> = windows.iter().map(CarLock::held).collect();
        assert_eq!(held, op["held"].as_array().unwrap().iter().map(|b| b.as_bool().unwrap()).collect::<Vec<_>>(), "{at} held");
    }
    ops.len()
}

fn trust_scenario(s: &Value, at: &str) -> usize {
    let ops = s["ops"].as_array().unwrap();
    for (i, op) in ops.iter().enumerate() {
        let at = format!("{at} {i} host {}", op["host"]);
        let host = text(&op["host"]);
        assert_eq!(classify_address(host).as_str(), text(&op["class"]), "{at}");
        let policy = AddressPolicy {
            allow_loopback: op["policy"]["loopback"].as_bool().unwrap(),
            ports: op["policy"]["ports"].as_array().map(|a| a.iter().map(num).collect()),
        };
        assert_eq!(address_refusal(host, num(&op["port"]), &policy).as_deref(), op["refusal"].as_str(), "{at}");
        let ifaces: Vec<Iface> = op["ifaces"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| Iface { name: text(&i["name"]).into(), address: text(&i["address"]).into(), netmask: text(&i["netmask"]).into() })
            .collect();
        let pick = match pick_interface(host, &ifaces, op["selected"].as_str()) {
            IfacePick::Ok(None) => Json::obj(vec![("ok", Json::Bool(true))]),
            IfacePick::Ok(Some((local, name))) => Json::obj(vec![("ok", Json::Bool(true)), ("local", Json::Str(local)), ("name", Json::Str(name))]),
            IfacePick::Refused(why) => Json::obj(vec![("ok", Json::Bool(false)), ("reason", Json::Str(why))]),
        };
        assert_eq!(stringify(&pick), text(&op["pick"]), "{at}");
        let resp = text(&op["resp"]);
        let resp = match resp.strip_prefix("zeros:") {
            // Long answers are recorded by length only: the rule looks at nothing but the length there.
            Some(n) => vec![0; n.parse().unwrap()],
            None => unhex(resp),
        };
        assert_eq!(impossible_reply(&unhex(text(&op["req"])), &resp), op["impossible"].as_str(), "{at}");
        assert_eq!(identity_mismatch(op["announced"].as_str(), "WBA1"), op["mismatch"].as_str(), "{at}");
    }
    ops.len()
}

fn js_scenario(s: &Value, at: &str) -> usize {
    let list = |k: &str| s[k].as_array().unwrap().clone();
    for c in list("numbers") {
        let x = num(&c[0]);
        assert_eq!(num_to_string(x), text(&c[1]), "{at} String {x:?}");
        assert_eq!(to_fixed1(x), text(&c[2]), "{at} toFixed {x:?}");
    }
    for c in list("texts") {
        let got = string_to_number(text(&c[0]));
        let want = num(&c[1]);
        assert!(got.to_bits() == want.to_bits() || (got.is_nan() && want.is_nan()), "{at} Number({:?}) = {got}, TypeScript {want}", c[0]);
    }
    for c in list("docs") {
        assert_eq!(parse(text(&c[0])).map(|j| stringify(&j)).as_deref(), c[1].as_str(), "{at} JSON {:?}", c[0]);
    }
    for c in list("times") {
        assert_eq!(clock_hhmm_utc(num(&c[0])), text(&c[1]), "{at} clock {}", c[0]);
    }
    list("numbers").len() + list("texts").len() + list("docs").len() + list("times").len()
}

#[test]
fn the_rust_gives_the_typescript_answers() {
    let path = std::env::var("OPENDIAG_LINK_CORPUS").unwrap_or_else(|_| concat!(env!("CARGO_MANIFEST_DIR"), "/testdata/scenarios.jsonl").into());
    let file = std::io::BufReader::new(std::fs::File::open(&path).unwrap());
    let mut count = std::collections::BTreeMap::<String, (usize, usize)>::new();
    for (n, line) in file.lines().enumerate() {
        let s: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let kind = text(&s["t"]).to_string();
        let at = format!("line {} {kind} seed {}", n + 1, s["seed"]);
        let ops = match kind.as_str() {
            "link" => link_scenario(&s, &at),
            "safe" => safe_scenario(&s, &at),
            "lock" => lock_scenario(&s, &at),
            "trust" => trust_scenario(&s, &at),
            "js" => js_scenario(&s, &at),
            other => panic!("{at}: {other}"),
        };
        let e = count.entry(kind).or_default();
        e.0 += 1;
        e.1 += ops;
    }
    println!("equal (scenarios, steps): {count:?}");
    assert_eq!(count.len(), 5, "every kind of scenario is replayed");
}
