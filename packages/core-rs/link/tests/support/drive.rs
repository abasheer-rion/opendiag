// Drives the link and the lock with arbitrary bytes and checks the safety properties after every step. Shared by the property tests
// (`tests/properties.rs`) and the fuzz target (`fuzz/fuzz_targets/link_machine.rs`), which include this file.

use opendiag_ceiling::Security;
use opendiag_link::*;
use std::cell::Cell;

pub struct Bytes<'a>(pub &'a [u8], pub usize);

impl Bytes<'_> {
    pub fn done(&self) -> bool {
        self.1 >= self.0.len()
    }
    fn u8(&mut self) -> u8 {
        let b = self.0.get(self.1).copied().unwrap_or(0);
        self.1 += 1;
        b
    }
    fn pick<T: Copy>(&mut self, a: &[T]) -> T {
        a[self.u8() as usize % a.len()]
    }
}

const TARGETS: [u16; 3] = [0x40, 0x72, 0xffff];
const DIDS: [u16; 3] = [0x3000, 0x3001, 0xf190];
const TIMES: [f64; 12] = [0.0, 1.0, 1000.0, 119_999.0, 120_000.0, 720_000.0, f64::NAN, f64::INFINITY, f64::NEG_INFINITY, -1.0, 1e300, 9_007_199_254_740_992.0];

fn spec(b: &mut Bytes, clear: bool) -> GrantSpec {
    let n = if clear { 0 } else { 1 + b.u8() % 2 };
    let dids = (0..n)
        .map(|i| {
            let len = 1 + usize::from(b.u8() % 2);
            DidSpec { did: DIDS[usize::from(i)], len, mask: (0..len).map(|_| b.u8()).collect(), saved: (0..len).map(|_| b.u8()).collect() }
        })
        .collect();
    let security = b.pick(&[Security::None, Security::Seed, Security::SimKey]);
    GrantSpec { target: b.pick(&TARGETS), dids, security, clear: clear.then(|| vec![b.pick(&TARGETS), 0x72]) }
}

fn frame(b: &mut Bytes, s: &GrantSpec) -> (f64, Vec<u8>) {
    let target = match b.u8() % 8 {
        0 => b.pick(&TIMES),
        1 => f64::from(b.pick(&TARGETS)),
        _ => f64::from(s.target),
    };
    let did = if s.dids.is_empty() { b.pick(&DIDS) } else { s.dids[usize::from(b.u8()) % s.dids.len()].did };
    let [hi, lo] = did.to_be_bytes();
    let data = match b.u8() % 10 {
        0..=2 => {
            let mut v = s.dids.iter().find(|d| d.did == did).map_or_else(|| vec![0], |d| d.saved.clone());
            if b.u8() % 3 == 0 {
                let i = usize::from(b.u8()) % v.len();
                v[i] ^= b.u8();
            }
            [vec![0x2e, hi, lo], v].concat()
        }
        3 => vec![0x22, hi, lo],
        4 => vec![0x10, b.pick(&[3, 3, 1, 2])],
        5 => vec![0x14, 0xff, 0xff, b.pick(&[0xff, 0x33])],
        6 => vec![0x27, b.pick(&[1, 2])],
        _ => (0..b.u8() % 6).map(|_| b.u8()).collect(),
    };
    (target, data)
}

fn good(data: &[u8]) -> Vec<u8> {
    let mut r = data.iter().take(4).copied().collect::<Vec<u8>>();
    if let Some(sid) = r.first_mut() {
        *sid = sid.wrapping_add(0x40);
    }
    if data.first() == Some(&0x10) && r.len() > 1 {
        r[1] &= 0x7f;
    }
    r
}

/// The properties of one armed link, as a shadow of what may be true.
#[allow(clippy::neg_cmp_op_on_partial_ord)] // a clock that is not a number must count as past the end
pub fn drive_link(data: &[u8]) {
    let b = &mut Bytes(data, 0);
    let mode = b.u8() % 3;
    let s = spec(b, mode == 2);
    let transport = b.pick(&[Transport::Simulator, Transport::Real]);
    let ttl = b.pick(&[None, Some(1.0), Some(2000.0), Some(f64::NAN), Some(1e9)]);
    let restore = b.pick(&[None, Some(0.0), Some(5000.0), Some(-1.0)]);
    let volts = b.pick(&[false, false, true]).then_some(Volts { target: 0x12 as f64, min_volts: 11.5, sag_volts: 0.6 });
    let opts = ArmOptions { ttl_ms: ttl, restore_ttl_ms: restore, volts, health: true, ..ArmOptions::default() };
    let start = b.pick(&[0.0, 1000.0, 1.7e12, f64::NAN]);
    let build = [arm, arm_restore, arm_clear][usize::from(mode)];
    let Ok(mut link) = build(transport, &s, &opts, start, 0.0) else { return };
    assert!(start.is_finite(), "no link without a clock");
    let ttl = ttl.unwrap_or(ARM_TTL_MS);
    let restore = restore.unwrap_or(RESTORE_TTL_MS);
    assert!(ttl > 0.0 && ttl <= ARM_TTL_MS && (0.0..=RESTORE_TTL_MS).contains(&restore));
    let expires = start + ttl;

    let mut env = Env::at(start);
    let mut pending: Option<Step> = None;
    let mut was_off = false;
    let mut ended = false;
    let mut cleared: Vec<f64> = Vec::new();
    while !b.done() {
        match b.u8() % 8 {
            0 => env.now += b.pick(&[1.0, 300.0, 2000.0, 119_999.0, 600_000.0]),
            1 => env.now = if b.u8() % 2 == 0 { b.pick(&TIMES) } else { expires + b.pick(&[-1.0, 0.0, 1.0]) },
            2 => env.drift = b.pick(&[0, 0, 1, 2]).into_drift(),
            3 => env.health += 1.0,
            _ => {}
        }
        let step = match b.u8() % 16 {
            0 => {
                link.disarm(DisarmCause::Owner, None, env.now);
                None
            }
            1 if b.u8() % 4 == 0 => {
                link.end(env.now);
                ended = true;
                None
            }
            2 | 3 => Some(link.tick(&env)),
            _ => Some(match pending.take() {
                Some(Step::Sleep { .. }) => link.after_sleep(&env),
                Some(Step::ReadBattery { .. }) => {
                    let mv = b.pick(&[12_600u16, 11_000, 0]);
                    let [h, l] = mv.to_be_bytes();
                    link.after_battery(if mv == 0 { Err(()) } else { Ok(vec![0x41, 0x42, h, l]) }, &env)
                }
                Some(Step::SendKeepAlive { .. }) => link.after_keepalive(if b.u8() % 4 == 0 { Err(()) } else { Ok(vec![0x7e, 0x00]) }, &env),
                Some(Step::Send { data, .. }) => link.after_send(if b.u8() % 6 == 0 { Err(()) } else { Ok(good(&data)) }, &env),
                _ => {
                    let (target, data) = frame(b, &s);
                    link.submit(target, &data, &env)
                }
            }),
        };
        let state = link.status(env.now).state;
        // Off stays off, and ended stays ended.
        assert!(!was_off || state != State::Armed, "a link came back on");
        assert!(!ended || state == State::Ended);
        was_off |= state != State::Armed;
        ended |= state == State::Ended;
        let Some(step) = step else { continue };
        match &step {
            Step::Send { target, data } => {
                assert!(state != State::Ended, "sent after the end");
                let live = state == State::Armed;
                if live {
                    assert!(env.now < expires, "sent as armed after expiry");
                }
                match data[0] {
                    0x2e => {
                        assert!(mode != 2 && *target == f64::from(s.target));
                        let did = u16::from_be_bytes([data[1], data[2]]);
                        let d = s.dids.iter().find(|d| d.did == did).expect("an unlisted block");
                        assert_eq!(data.len() - 3, d.saved.len());
                        for (i, v) in data[3..].iter().enumerate() {
                            let allowed = if live && mode == 0 { d.mask[i] } else { 0 };
                            assert_eq!((v ^ d.saved[i]) & !allowed, 0, "a byte that may not change");
                        }
                        assert!(env.now < expires + restore, "put back after the put-back time");
                    }
                    0x14 => {
                        assert!(live && mode == 2 && data[1..] == [0xff, 0xff, 0xff]);
                        assert!(!cleared.contains(target), "a module cleared twice");
                        cleared.push(*target);
                    }
                    0x10 => assert!(data[1] == 0x01 || (data[1] == 0x03 && *target == f64::from(s.target))),
                    0x27 => assert!(data[1] == 0x01 || transport == Transport::Simulator),
                    0x3e => {}
                    sid => assert!(matches!(sid, 0x01 | 0x02 | 0x03 | 0x07 | 0x09 | 0x0a | 0x19 | 0x22), "sent service {sid:#x}"),
                }
                pending = Some(step.clone());
            }
            Step::SendKeepAlive { target } => {
                assert!(state != State::Ended && *target == s.target);
                pending = Some(step.clone());
            }
            Step::Sleep { ms } => {
                assert!(*ms > 0.0);
                pending = Some(step.clone());
            }
            Step::ReadBattery { .. } => pending = Some(step.clone()),
            Step::Finished(_) => {}
            // A second request (or tick) while one is out is refused without any change.
            Step::Misuse => {}
        }
        // Expiry always disarms: once the link has looked at the clock past the end, it is off.
        if matches!(step, Step::Send { .. }) && !(env.now < expires) {
            assert!(state == State::Disarmed);
        }
    }
    // A tick past the end always leaves the link off.
    env.now = expires;
    let _ = link.tick(&env);
    assert!(link.status(env.now).state != State::Armed, "expiry did not disarm");
}

trait IntoDrift {
    fn into_drift(self) -> Drift;
}

impl IntoDrift for i32 {
    fn into_drift(self) -> Drift {
        match self {
            1 => Drift::Said("moved".into()),
            2 => Drift::Threw,
            _ => Drift::None,
        }
    }
}

struct Host<'a> {
    now: &'a Cell<f64>,
    alive: &'a Cell<u8>,
}

impl LockHost for Host<'_> {
    fn now(&self) -> f64 {
        self.now.get()
    }
    fn pid_alive(&self, pid: f64) -> bool {
        self.alive.get() & (1 << (pid as u8)) != 0
    }
    fn clock_text(&self, _: f64) -> String {
        "00:00".into()
    }
}

/// Three windows on one car, a clock that may jump or be nonsense, processes that die: never two holders.
pub fn drive_lock(data: &[u8]) {
    let b = &mut Bytes(data, 0);
    let now = Cell::new(1.7e12);
    let alive = Cell::new(0b111u8);
    let clock = || now.get();
    let mut store = MemoryLeaseStorage::new(&clock);
    let host = Host { now: &now, alive: &alive };
    let boot = b.pick(&[None, Some(1.69e12)]);
    let mut w: Vec<CarLock> = (0..3)
        .map(|i| {
            let mut o = LockOptions::new("WBA", "cable", f64::from(i), &format!("session-{i}"));
            o.boot = boot;
            CarLock::new(o)
        })
        .collect();
    let mut dead = [false; 3];
    while !b.done() {
        let i = usize::from(b.u8() % 3);
        match b.u8() % 8 {
            0 | 1 if !dead[i] => {
                if w[i].acquire(&mut store, &host).is_ok() {
                    assert!(w[i].held());
                }
            }
            2 if !dead[i] => w[i].release(&mut store),
            3 if !dead[i] => {
                let _ = w[i].beat(&mut store, &host);
            }
            4 if !dead[i] => w[i].release_all(&mut store),
            5 => now.set(now.get() + b.pick(&[1.0, 30_001.0, 1e9, -1e9])),
            6 => now.set(b.pick(&[1.7e12, f64::NAN, f64::INFINITY, -1.0, 1e300])),
            // A window's process dies. It never acts again.
            7 => {
                dead[i] = true;
                alive.set(alive.get() & !(1 << i));
            }
            _ => {}
        }
        let holders: Vec<usize> = (0..3).filter(|&i| !dead[i] && w[i].assert_held(&store).is_ok()).collect();
        assert!(holders.len() <= 1, "two holders: {holders:?}");
    }
}
