//! The per-car lease lock, ported from `packages/core/src/pro/lock.ts` (`CarLock`).
//!
//! Sans-IO. The lease file lives behind [`LeaseStorage`] (the host does the atomic write), the clock, the process check and the
//! local-time text come from [`LockHost`]. Two windows on one car are two `CarLock`s over one storage. The background refresh
//! (`startHeartbeat`) is the host's timer: it calls [`CarLock::beat`].
//!
//! Where this file and the TypeScript differ, the TypeScript wins until it is changed first.

use crate::js::{is_integer, num_to_string};
use crate::json::{parse as json_parse, stringify, too_deep, Json};

/// Where the lease file is kept. Same contract as the TypeScript `LeaseStorage`.
pub trait LeaseStorage {
    /// Create only if absent, and show up whole. False when the file is already there.
    fn create(&mut self, name: &str, text: &str) -> bool;
    fn read(&self, name: &str) -> Option<String>;
    /// Replace the whole file at once.
    fn replace(&mut self, name: &str, text: &str);
    fn remove(&mut self, name: &str);
    /// Milliseconds since the file last changed, by the storage's own clock. None if absent.
    fn age_ms(&self, name: &str) -> Option<f64>;
}

/// What the lock needs from the machine, besides the storage.
pub trait LockHost {
    /// The clock, ms since 1970. Read at the same places the TypeScript reads `now()`.
    fn now(&self) -> f64;
    /// True while a process with this id exists. "Cannot tell" must be answered true.
    fn pid_alive(&self, pid: f64) -> bool;
    /// Local "HH:MM" of a time, as `new Date(ms).toTimeString().slice(0, 5)` ("Inval" for a time that is not a date).
    fn clock_text(&self, ms: f64) -> String;
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LockState {
    Free,
    Mine,
    Other,
    Waiting,
}

impl LockState {
    pub const fn as_str(self) -> &'static str {
        match self {
            LockState::Free => "free",
            LockState::Mine => "mine",
            LockState::Other => "other",
            LockState::Waiting => "waiting",
        }
    }
}

/// What the window shows. `Other` and `Waiting` always carry a plain sentence.
#[derive(Clone, Debug, PartialEq)]
pub struct LockView {
    pub state: LockState,
    pub message: String,
}

fn view(state: LockState, message: impl Into<String>) -> LockView {
    LockView { state, message: message.into() }
}

const LOST_TEXT: &str = "This window no longer holds the lock on this car. Another Pro window may have taken over. Nothing more was written or put back. Check the car before going on.";

#[derive(Clone, Debug, PartialEq)]
pub enum LockError {
    /// Someone else holds the car, or the lock cannot be judged yet. Nothing was changed.
    Busy(LockView),
    /// This window no longer holds the car. It must stop.
    Lost(String),
    /// The TypeScript throws a `TypeError` here (a guard file that reads as `null`, or a boot time that cannot be made a number).
    TypeError,
}

pub struct LockOptions {
    pub car: String,
    pub adapter: String,
    pub pid: f64,
    pub boot: Option<f64>,
    pub session: String,
    pub ttl_ms: f64,
    pub skew_ms: f64,
}

impl LockOptions {
    pub fn new(car: &str, adapter: &str, pid: f64, session: &str) -> LockOptions {
        LockOptions { car: car.into(), adapter: adapter.into(), pid, boot: None, session: session.into(), ttl_ms: 30_000.0, skew_ms: 5_000.0 }
    }
}

/// Boot times are worked out from the clock, so they wobble a little. A restart moves them by far more.
const BOOT_SLACK_MS: f64 = 10.0 * 60_000.0;

/// The car's name as part of a file name: every UTF-16 unit that is not a letter, digit, `_` or `-` becomes `_`.
fn safe(car: &str) -> String {
    car.encode_utf16().map(|u| u8::try_from(u).ok().filter(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-')).map_or('_', char::from)).collect()
}

fn say(n: f64) -> String {
    if n < 90_000.0 {
        format!("{} seconds", num_to_string((n / 1000.0).ceil().max(1.0)))
    } else {
        format!("{} minutes", num_to_string((n / 60_000.0).ceil()))
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Lease {
    pub car: String,
    pub session: String,
    pub pid: f64,
    pub started: f64,
    pub adapter: String,
    pub beat: f64,
    pub expires: f64,
    /// Not checked on reading: whatever the file says, if it says anything. JavaScript subtracts it, so it is kept as parsed.
    pub boot: Option<Json>,
}

fn num_of(j: Option<&Json>) -> Option<f64> {
    match j {
        Some(Json::Num(n)) => Some(*n),
        _ => None,
    }
}

fn str_of(j: Option<&Json>) -> Option<String> {
    match j {
        Some(Json::Str(s)) => Some(s.clone()),
        _ => None,
    }
}

/// `parse` in the TypeScript: a lease if the text is one, nothing if it is damaged or from another schema.
pub fn parse_lease(text: &str) -> Option<Lease> {
    let l = json_parse(text)?;
    if num_of(l.get("schema")) != Some(1.0) {
        return None;
    }
    let session = str_of(l.get("session"))?;
    if session.encode_utf16().count() < 8 {
        return None;
    }
    let car = str_of(l.get("car"))?;
    let pid = num_of(l.get("pid")).filter(|p| is_integer(*p))?;
    let adapter = str_of(l.get("adapter"))?;
    let started = num_of(l.get("started")).filter(|x| x.is_finite())?;
    let beat = num_of(l.get("beat")).filter(|x| x.is_finite())?;
    let expires = num_of(l.get("expires")).filter(|x| x.is_finite())?;
    Some(Lease { car, session, pid, started, adapter, beat, expires, boot: l.get("boot").cloned() })
}

/// Would JavaScript throw when it turns this parsed value into a number? (An object with its own `toString` key.)
fn throws_as_number(j: &Json) -> bool {
    match j {
        Json::Obj(_) => j.get("toString").is_some(),
        Json::Arr(a) => a.iter().any(throws_as_number),
        _ => false,
    }
}

/// How another session's readable lease stands.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ForeignLease {
    /// Its holder is running. Never pushed out.
    Live,
    FromFuture,
    NotYetExpired,
    /// May be taken over.
    Stale,
}

/// `alive` is: the holder's process exists AND the lease is from this start of the computer.
pub(crate) fn foreign_lease(alive: bool, beat: f64, expires: f64, now: f64, ttl_ms: f64, skew_ms: f64) -> ForeignLease {
    // Alive wins over everything: a slow or paused window keeps its car whatever the clock says.
    if alive {
        ForeignLease::Live
    } else if beat > now + skew_ms || expires > now + ttl_ms + skew_ms {
        ForeignLease::FromFuture
    } else if now <= expires {
        ForeignLease::NotYetExpired
    } else {
        ForeignLease::Stale
    }
}

enum Judged {
    Free,
    Mine,
    Live(Lease),
    Stale(Lease),
    Wait(String),
    DamagedOld,
}

pub struct CarLock {
    session: String,
    file: String,
    car: String,
    adapter: String,
    pid: f64,
    boot: Option<f64>,
    ttl_ms: f64,
    skew_ms: f64,
    depth: usize,
    started: f64,
    n: f64,
    lost: bool,
    log: Vec<(String, Json)>,
}

impl CarLock {
    pub fn new(o: LockOptions) -> CarLock {
        CarLock {
            file: format!("lock-{}.lease", safe(&o.car)),
            session: o.session,
            car: o.car,
            adapter: o.adapter,
            pid: o.pid,
            boot: o.boot,
            ttl_ms: o.ttl_ms,
            skew_ms: o.skew_ms,
            depth: 0,
            started: 0.0,
            n: 0.0,
            lost: false,
            log: Vec::new(),
        }
    }

    pub fn file(&self) -> &str {
        &self.file
    }

    pub fn held(&self) -> bool {
        self.depth > 0 && !self.lost
    }

    /// Journal lines since the last call.
    pub fn drain_log(&mut self) -> Vec<(String, Json)> {
        std::mem::take(&mut self.log)
    }

    fn mint(&mut self, host: &dyn LockHost) -> String {
        let now = host.now();
        if self.started == 0.0 {
            self.started = now;
        }
        let mut items = vec![
            ("schema", Json::Num(1.0)),
            ("car", Json::Str(self.car.clone())),
            ("session", Json::Str(self.session.clone())),
            ("pid", Json::Num(self.pid)),
            ("started", Json::Num(self.started)),
            ("adapter", Json::Str(self.adapter.clone())),
            ("beat", Json::Num(now)),
            ("expires", Json::Num(now + self.ttl_ms)),
            ("n", Json::Num(self.n)),
        ];
        self.n += 1.0;
        if let Some(b) = self.boot {
            items.push(("boot", Json::Num(b)));
        }
        stringify(&Json::obj(items))
    }

    fn judge(&self, storage: &dyn LeaseStorage, host: &dyn LockHost, text: Option<&str>) -> Result<Judged, LockError> {
        let Some(text) = text else { return Ok(Judged::Free) };
        let Some(lease) = parse_lease(text) else {
            // Half-written or damaged. It might belong to a live window, so it is waited out, never trusted as free.
            let age = storage.age_ms(&self.file).unwrap_or(0.0);
            // Too deeply nested to read here is not damaged: the TypeScript reads it, and it may name a live holder. Never moved aside.
            return Ok(if age >= self.ttl_ms && !too_deep(text) {
                Judged::DamagedOld
            } else {
                Judged::Wait("The lock for this car cannot be read right now. Try again in a minute. Nothing was changed.".into())
            });
        };
        if lease.session == self.session {
            return Ok(Judged::Mine);
        }
        let now = host.now();
        let earlier_boot = match (&lease.boot, self.boot) {
            (Some(b), Some(_)) if throws_as_number(b) => return Err(LockError::TypeError),
            (Some(b), Some(mine)) => (b.to_js_number() - mine).abs() > BOOT_SLACK_MS,
            _ => false,
        };
        let alive = !earlier_boot && host.pid_alive(lease.pid);
        Ok(match foreign_lease(alive, lease.beat, lease.expires, now, self.ttl_ms, self.skew_ms) {
            ForeignLease::Live => Judged::Live(lease),
            ForeignLease::FromFuture => Judged::Wait("The lock for this car carries a time ahead of this computer's clock, so it is not safe to take over yet. Try again later. Nothing was changed.".into()),
            ForeignLease::NotYetExpired => Judged::Wait(format!("A Pro window on this computer stopped suddenly while changing this car. Its lock clears in {}. Nothing was changed.", say(lease.expires - now))),
            ForeignLease::Stale => Judged::Stale(lease),
        })
    }

    fn busy_view(&self, host: &dyn LockHost, j: &Judged) -> LockView {
        match j {
            Judged::Wait(why) => view(LockState::Waiting, why.clone()),
            Judged::Live(l) => {
                let via = if l.adapter == self.adapter { String::new() } else { format!(" through a different adapter ({})", l.adapter) };
                view(
                    LockState::Other,
                    format!(
                        "Another Pro window is changing this car{}, since {}. Wait for it to finish. Reading still works. Nothing was changed.",
                        via,
                        host.clock_text(l.started)
                    ),
                )
            }
            _ => view(LockState::Free, ""),
        }
    }

    /// Someone created the file between our look and our create. Say who, or ask for a retry.
    fn raced(&self, storage: &dyn LeaseStorage, host: &dyn LockHost) -> Result<LockView, LockError> {
        let text = storage.read(&self.file);
        let v = self.busy_view(host, &self.judge(storage, host, text.as_deref())?);
        Ok(if !v.message.is_empty() {
            v
        } else {
            view(LockState::Waiting, "Another Pro window took this car's lock a moment ago. Try again. Nothing was changed.")
        })
    }

    /// Look only. Safe for read-only jobs and for the status line.
    pub fn view(&self, storage: &dyn LeaseStorage, host: &dyn LockHost) -> Result<LockView, LockError> {
        let text = storage.read(&self.file);
        let j = self.judge(storage, host, text.as_deref())?;
        Ok(match j {
            Judged::Mine => {
                if self.lost {
                    view(LockState::Waiting, LOST_TEXT)
                } else {
                    view(LockState::Mine, "")
                }
            }
            Judged::Live(_) | Judged::Wait(_) => self.busy_view(host, &j),
            _ => view(LockState::Free, ""),
        })
    }

    /// Take the lock, or return `Busy` with plain words. Taking it again from the same session just counts.
    /// `Ok(Some(from))` says whose stale lock was taken over.
    pub fn acquire(&mut self, storage: &mut dyn LeaseStorage, host: &dyn LockHost) -> Result<Option<String>, LockError> {
        if self.depth > 0 && !self.lost {
            self.assert_held(storage)?;
            self.depth += 1;
            return Ok(None);
        }
        self.lost = false;
        self.depth = 0;
        let text = storage.read(&self.file);
        let j = self.judge(storage, host, text.as_deref())?;
        let mut from: Option<String> = None;
        match &j {
            Judged::Free => {
                let m = self.mint(host);
                if !storage.create(&self.file, &m) {
                    return Err(LockError::Busy(self.raced(storage, host)?));
                }
            }
            Judged::Mine => {
                // Left by an earlier run of this same session id, which cannot happen with random ids. Treat as ours and refresh.
                let m = self.mint(host);
                storage.replace(&self.file, &m);
            }
            Judged::Stale(_) | Judged::DamagedOld => {
                from = Some(self.take_over(storage, host, text.as_deref().unwrap_or(""), &j)?);
            }
            Judged::Live(_) | Judged::Wait(_) => return Err(LockError::Busy(self.busy_view(host, &j))),
        }
        self.depth = 1;
        let mut data = vec![("car", Json::Str(self.car.clone()))];
        if let Some(f) = &from {
            data.push(("tookOverFrom", Json::Str(f.clone())));
        }
        self.log.push(("lock_acquired".into(), Json::obj(data)));
        Ok(from)
    }

    /// Two windows may both see a stale lock. A short guard file lets only one of them replace it.
    fn take_over(&mut self, storage: &mut dyn LeaseStorage, host: &dyn LockHost, seen: &str, j: &Judged) -> Result<String, LockError> {
        let guard = format!("{}.takeover", self.file);
        let mine = stringify(&Json::obj(vec![("session", Json::Str(self.session.clone())), ("at", Json::Num(host.now()))]));
        if !storage.create(&guard, &mine) {
            let g = json_parse(&storage.read(&guard).unwrap_or_else(|| "{}".into())).unwrap_or_else(|| Json::Obj(Vec::new()));
            if g == Json::Null {
                // `g.at` on null: the TypeScript throws a TypeError here.
                return Err(LockError::TypeError);
            }
            let old = match g.get("at") {
                Some(Json::Num(at)) => host.now() - at > 10_000.0,
                _ => true,
            };
            if old {
                storage.remove(&guard);
            }
            return Err(LockError::Busy(view(
                LockState::Waiting,
                "Another Pro window is taking over this car's lock right now. Try again in a moment. Nothing was changed.",
            )));
        }
        let result = (|| {
            // Look again under the guard. If anything moved, we are not the one who may take it.
            if storage.read(&self.file).as_deref() != Some(seen) {
                return Err(LockError::Busy(view(
                    LockState::Waiting,
                    "The lock for this car changed while it was being taken over. Try again. Nothing was changed.",
                )));
            }
            let from = match j {
                Judged::Stale(l) => format!("{} (process {})", l.adapter, num_to_string(l.pid)),
                _ => {
                    storage.replace(&format!("{}.damaged-{}", self.file, num_to_string(host.now())), seen);
                    "an earlier window".to_string()
                }
            };
            let m = self.mint(host);
            storage.replace(&self.file, &m);
            Ok(from)
        })();
        storage.remove(&guard);
        result
    }

    /// Still ours? `Lost` when the file is gone, damaged, or someone else's. Cheap, so it runs before every step.
    pub fn assert_held(&mut self, storage: &dyn LeaseStorage) -> Result<(), LockError> {
        if self.depth == 0 {
            return Err(LockError::Lost("This job does not hold the lock on this car, so it was not allowed to go on.".into()));
        }
        if self.lost {
            return Err(LockError::Lost(LOST_TEXT.into()));
        }
        let l = storage.read(&self.file).and_then(|t| parse_lease(&t));
        match l {
            Some(l) if l.session == self.session => Ok(()),
            _ => {
                self.lost = true;
                Err(LockError::Lost(LOST_TEXT.into()))
            }
        }
    }

    /// Push the end time out. Called on a timer while held.
    pub fn beat(&mut self, storage: &mut dyn LeaseStorage, host: &dyn LockHost) -> Result<(), LockError> {
        self.assert_held(storage)?;
        let m = self.mint(host);
        storage.replace(&self.file, &m);
        Ok(())
    }

    /// Give the car back. Safe to call on every exit path, and safe to call twice. Never removes someone else's lease.
    pub fn release(&mut self, storage: &mut dyn LeaseStorage) {
        if self.depth == 0 {
            return;
        }
        self.depth -= 1;
        if self.depth > 0 {
            return;
        }
        if let Some(l) = storage.read(&self.file).and_then(|t| parse_lease(&t)) {
            if l.session == self.session {
                storage.remove(&self.file);
            }
        }
        self.lost = false;
        self.log.push(("lock_released".into(), Json::obj(vec![("car", Json::Str(self.car.clone()))])));
    }

    /// App quit: let go whatever the depth.
    pub fn release_all(&mut self, storage: &mut dyn LeaseStorage) {
        self.depth = self.depth.min(1);
        self.release(storage);
    }
}

/// A plain in-memory storage with the same behaviour as the TypeScript `MemoryLeaseStorage`, for tests and the simulator.
pub struct MemoryLeaseStorage<'a> {
    pub files: Vec<(String, String, f64)>,
    clock: &'a dyn Fn() -> f64,
}

impl<'a> MemoryLeaseStorage<'a> {
    pub fn new(clock: &'a dyn Fn() -> f64) -> Self {
        MemoryLeaseStorage { files: Vec::new(), clock }
    }

    fn index(&self, name: &str) -> Option<usize> {
        self.files.iter().position(|(n, _, _)| n == name)
    }
}

impl LeaseStorage for MemoryLeaseStorage<'_> {
    fn create(&mut self, name: &str, text: &str) -> bool {
        if self.index(name).is_some() {
            return false;
        }
        self.files.push((name.into(), text.into(), (self.clock)()));
        true
    }
    fn read(&self, name: &str) -> Option<String> {
        self.index(name).map(|i| self.files[i].1.clone())
    }
    fn replace(&mut self, name: &str, text: &str) {
        let at = (self.clock)();
        match self.index(name) {
            Some(i) => self.files[i] = (name.into(), text.into(), at),
            None => self.files.push((name.into(), text.into(), at)),
        }
    }
    fn remove(&mut self, name: &str) {
        if let Some(i) = self.index(name) {
            self.files.remove(i);
        }
    }
    fn age_ms(&self, name: &str) -> Option<f64> {
        self.index(name).map(|i| (self.clock)() - self.files[i].2)
    }
}
