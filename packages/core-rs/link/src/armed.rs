//! The read-only link and the time-boxed armed link, ported from `packages/core/src/pro/safe-link.ts`.
//!
//! Sans-IO. Nothing here opens a socket, sleeps, reads a clock or starts a timer. The host asks, the link answers with a [`Step`]
//! ("sleep this long", "read the battery", "send these bytes", "refuse"), the host does it and tells the link what came back.
//! Every frame, of both links, goes through the hard ceiling ([`opendiag_ceiling::decide`]) before a `Step::Send` is produced.
//! There is no function here that turns bytes into a `Send` without that check, and no flag, option or feature that skips it.
//!
//! Where this file and the TypeScript differ, the TypeScript wins until it is changed first.

use crate::js::to_fixed1;
use crate::json::Json;
use opendiag_ceiling::{decide, Decision, DidGrant, Frame, Grant, Mode, Security};

/// How long one job may write after arming. A guess. Same as the TypeScript.
pub const ARM_TTL_MS: f64 = 120_000.0;
/// How long after a disarm the saved copy may still be put back. A guess.
pub const RESTORE_TTL_MS: f64 = 600_000.0;
/// Settle time after a write before the next frame to the car. A guess.
pub const WRITE_GAP_MS: f64 = 300.0;
/// Keep-alive to the module being written, while armed. The host runs the timer.
pub const KEEP_ALIVE_MS: f64 = 2000.0;
/// Most bytes one block of a grant may have. The TypeScript has no limit; a number this large is refused here (stricter, never looser).
pub const MAX_BLOCK_LEN: usize = 65_535;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DisarmCause {
    Expired,
    Refused,
    Owner,
    Cancelled,
    Drift,
    Keepalive,
    Health,
    Battery,
    Ended,
}

impl DisarmCause {
    pub const fn as_str(self) -> &'static str {
        match self {
            DisarmCause::Expired => "expired",
            DisarmCause::Refused => "refused",
            DisarmCause::Owner => "owner",
            DisarmCause::Cancelled => "cancelled",
            DisarmCause::Drift => "drift",
            DisarmCause::Keepalive => "keepalive",
            DisarmCause::Health => "health",
            DisarmCause::Battery => "battery",
            DisarmCause::Ended => "ended",
        }
    }

    /// The plain sentence for a cause. Byte for byte the TypeScript `CAUSE_WORDS`.
    pub const fn words(self) -> &'static str {
        match self {
            DisarmCause::Expired => "The time allowed for writing ran out, so writing was switched off.",
            DisarmCause::Refused => "A request that is never allowed was refused, so writing was switched off.",
            DisarmCause::Owner => "You stopped it, so writing was switched off.",
            DisarmCause::Cancelled => "The job was cancelled, so writing was switched off.",
            DisarmCause::Drift => "Something changed on the car or the connection, so writing was switched off.",
            DisarmCause::Keepalive => "The module stopped answering the keep-alive, so writing was switched off.",
            DisarmCause::Health => "The adapter is answering out of step, so writing was switched off.",
            DisarmCause::Battery => "The car's battery is not steady enough, so writing was switched off.",
            DisarmCause::Ended => "The job ended.",
        }
    }
}

/// What the link underneath is, decided by the host from what it IS, never from a name.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Transport {
    Simulator,
    Real,
}

/// What an armed link must sit on. `None` in the options means not checked.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Require {
    Simulator,
    Adapter,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    Change,
    Restore,
    Clear,
}

impl Scope {
    pub const fn as_str(self) -> &'static str {
        match self {
            Scope::Change => "change",
            Scope::Restore => "restore",
            Scope::Clear => "clear",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Armed,
    Disarmed,
    Ended,
}

impl State {
    pub const fn as_str(self) -> &'static str {
        match self {
            State::Armed => "armed",
            State::Disarmed => "disarmed",
            State::Ended => "ended",
        }
    }
}

/// One block a permission lets through. Owned copy.
#[derive(Clone, Debug, PartialEq)]
pub struct DidSpec {
    pub did: u16,
    pub len: usize,
    pub mask: Vec<u8>,
    pub saved: Vec<u8>,
}

/// What a job may do, before it has a time limit. Mirrors the TypeScript `GrantSpec`.
#[derive(Clone, Debug, PartialEq)]
pub struct GrantSpec {
    pub target: u16,
    pub dids: Vec<DidSpec>,
    pub security: Security,
    pub clear: Option<Vec<u16>>,
}

/// The same blocks with no bit allowed to change: only the saved copy itself may be written. Clearing is dropped.
pub fn restore_spec(spec: &GrantSpec) -> GrantSpec {
    GrantSpec {
        target: spec.target,
        dids: spec.dids.iter().map(|d| DidSpec { did: d.did, len: d.len, mask: vec![0; d.len.min(MAX_BLOCK_LEN)], saved: d.saved.clone() }).collect(),
        security: spec.security,
        clear: None,
    }
}

/// Why a link could not be built. `kind` is the JavaScript error class the TypeScript throws.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArmError {
    pub kind: ErrKind,
    pub message: &'static str,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ErrKind {
    Error,
    RangeError,
}

fn err(message: &'static str) -> ArmError {
    ArmError { kind: ErrKind::Error, message }
}

/// Everything `ArmOptions` carries that the sans-IO core needs. The timer, the clock and the log are the host's.
#[derive(Clone, Debug)]
pub struct ArmOptions {
    pub ttl_ms: Option<f64>,
    pub restore_ttl_ms: Option<f64>,
    pub gap_ms: f64,
    /// Watch the battery through this module while armed.
    pub volts: Option<Volts>,
    pub require: Option<Require>,
    /// A health count is supplied in every [`Env`].
    pub health: bool,
}

impl Default for ArmOptions {
    fn default() -> Self {
        ArmOptions { ttl_ms: None, restore_ttl_ms: None, gap_ms: WRITE_GAP_MS, volts: None, require: None, health: false }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Volts {
    pub target: f64,
    pub min_volts: f64,
    pub sag_volts: f64,
}

/// What the drift check said, supplied fresh by the host on every call.
#[derive(Clone, Debug, PartialEq)]
pub enum Drift {
    /// Nothing drifted (no check, or it returned nothing or an empty string).
    None,
    /// Something drifted, with the plain sentence.
    Said(String),
    /// The check itself threw.
    Threw,
}

/// The facts the host supplies with every call: the clock, the drift check, the adapter's running count of unmatched replies.
#[derive(Clone, Debug)]
pub struct Env {
    pub now: f64,
    pub drift: Drift,
    pub health: f64,
}

impl Env {
    pub fn at(now: f64) -> Env {
        Env { now, drift: Drift::None, health: 0.0 }
    }
}

/// What the screen shows. Mirrors `ArmedStatus`.
#[derive(Clone, Debug, PartialEq)]
pub struct Status {
    pub state: State,
    pub scope: Scope,
    pub target: u16,
    pub remaining_ms: f64,
    pub cause: Option<DisarmCause>,
    pub plain: Option<String>,
    pub writes: u64,
    pub refused: u64,
    pub keep_alive_misses: u64,
}

/// The error the TypeScript throws for a frame the link will not send.
#[derive(Clone, Debug, PartialEq)]
pub struct Disarmed {
    pub why: DisarmCause,
    pub plain: String,
}

impl Disarmed {
    /// `Error.message`.
    pub fn message(&self) -> String {
        format!("writing is off: {}", self.plain)
    }
}

/// What the link reports, in order. `Changed` is the screen callback, `Log` is the journal.
#[derive(Clone, Debug, PartialEq)]
pub enum Event {
    Changed(Status),
    Log(String, Json),
}

/// The host's own answer from the car, for one raw request.
pub type Raw = Result<Vec<u8>, ()>;

/// How a request or a tick ended.
#[derive(Clone, Debug, PartialEq)]
pub enum Outcome {
    /// The reply, checked to answer this request.
    Replied(Vec<u8>),
    /// Refused here. Nothing was sent (or, after a disarm, only the saved copy may go).
    Disarmed(Disarmed),
    /// The car answered, but not to this request. The message is the TypeScript `ReplyMismatch` message.
    Mismatch(String),
    /// The raw request failed; the host passes its own error on.
    RawFailed,
    /// A tick finished.
    Ticked,
    /// A tick arrived while a request was waiting to settle. The limits were checked; call `tick` again once the request is done.
    TickLater,
}

/// What the host must do next.
#[derive(Clone, Debug, PartialEq)]
pub enum Step {
    /// Wait this long, then call `after_sleep`.
    Sleep {
        ms: f64,
    },
    /// Request `[0x01, 0x42]` from this module, then call `after_battery`.
    ReadBattery {
        target: f64,
    },
    /// Request `[0x3e, 0x00]` from the granted module, then call `after_keepalive`.
    SendKeepAlive {
        target: u16,
    },
    /// Request exactly these bytes (with the caller's own timeout), then call `after_send`. The only way a frame leaves.
    Send {
        target: f64,
        data: Vec<u8>,
    },
    Finished(Outcome),
    /// The host called out of order. Nothing changed.
    Misuse,
}

fn hex(n: f64) -> String {
    // Only called with a target the ceiling has accepted, so a whole number from 0 to 65535.
    format!("{:x}", n as u32)
}

fn answers(req: &[u8], resp: &[u8]) -> bool {
    let Some(&sid) = req.first() else { return false };
    if resp.is_empty() {
        return false;
    }
    if resp[0] == 0x7f {
        return resp.len() >= 3 && resp[1] == sid;
    }
    if resp[0] != sid.wrapping_add(0x40) {
        return false;
    }
    let r = |i: usize| resp.get(i).copied();
    let q = |i: usize| req.get(i).copied();
    match sid {
        0x01 | 0x02 | 0x09 => req.len() < 2 || r(1) == q(1),
        0x22 => req.len() < 3 || (r(1) == q(1) && r(2) == q(2)),
        0x2e => resp.len() >= 3 && req.len() >= 3 && r(1) == q(1) && r(2) == q(2),
        // The TypeScript `answers` also has rules for 0x11 and 0x31. The ceiling never lets either out, so no reply to one is ever matched.
        0x10 | 0x19 | 0x27 | 0x3e => req.len() < 2 || r(1) == q(1).map(|b| b & 0x7f),
        _ => true,
    }
}

/// `Math.max(0, expiresAt - now)`: a clock that is not a number stays not a number (Rust's `max` would drop it).
fn time_left(expires_at: f64, now: f64) -> f64 {
    let left = expires_at - now;
    if left.is_nan() {
        left
    } else {
        left.max(0.0)
    }
}

/// Has the time run out? Written so that a clock that is not a number counts as run out, never as no limit.
#[allow(clippy::neg_cmp_op_on_partial_ord)] // on purpose: `now >= expires_at` would let a NaN through
pub(crate) fn expired(now: f64, expires_at: f64) -> bool {
    !(now < expires_at)
}

// ---------------------------------------------------------------------------------------------------------------------
// The read-only link

/// Reads only. Built on the same ceiling as the armed link, with no permission to write at all.
#[derive(Debug)]
pub struct SafeLink {
    refused: u64,
    transport: Transport,
}

/// A read-only link refused a frame. `message` is the text of the TypeScript `WriteBlockedError`.
#[derive(Clone, Debug, PartialEq)]
pub struct Blocked {
    pub message: String,
}

impl SafeLink {
    pub fn new(transport: Transport) -> SafeLink {
        SafeLink { refused: 0, transport }
    }

    pub fn simulated(&self) -> bool {
        self.transport == Transport::Simulator
    }

    pub fn refused(&self) -> u64 {
        self.refused
    }

    /// May this frame go? `Ok(())` means send exactly these bytes. Nothing that changes the car can pass: there is no grant.
    pub fn check(&mut self, target: f64, data: &[u8]) -> Result<(), Blocked> {
        match decide(Frame { target, data }, &Mode::Safe) {
            Decision::Accept => Ok(()),
            Decision::Refuse(r) => {
                self.refused += 1;
                let mut plain = String::new();
                let _ = r.write_plain(&mut plain);
                Err(Blocked { message: format!("read-only mode: service 0x{:x} is not allowed ({})", data.first().copied().unwrap_or(0), plain) })
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// The armed link

#[derive(Clone, Debug)]
pub(crate) struct OwnGrant {
    pub(crate) target: u16,
    pub(crate) dids: Vec<DidSpec>,
    pub(crate) security: Security,
    pub(crate) clear: Option<Vec<u16>>,
    pub(crate) expires_at: f64,
}

impl OwnGrant {
    pub(crate) fn decide(&self, target: f64, data: &[u8], now: f64) -> Decision {
        let dids: Vec<DidGrant<'_>> = self.dids.iter().map(|d| DidGrant { did: d.did, len: d.len, mask: &d.mask, saved: &d.saved }).collect();
        let grant = Grant { target: self.target, dids: &dids, security: self.security, clear: self.clear.as_deref(), expires_at: self.expires_at };
        decide(Frame { target, data }, &Mode::Armed { grant, now })
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Pending {
    Idle,
    Gap,
    /// Battery read. `must` is true before a frame that changes the car. `then_send` says whether a frame waits behind it.
    Battery {
        must: bool,
        then_send: bool,
    },
    KeepAlive,
    Send {
        is_write: bool,
        is_clear: bool,
    },
}

/// Permission to write one module for a short time, built only by [`arm`], [`arm_restore`] or [`arm_clear`].
#[derive(Debug)]
pub struct ArmedLink {
    simulated: bool,
    grant: OwnGrant,
    restore_grant: OwnGrant,
    scope: Scope,
    state: State,
    cause: Option<DisarmCause>,
    plain: Option<String>,
    writes: u64,
    refused: u64,
    misses: u64,
    needs_read_back: Option<u16>,
    last_write_end: Option<f64>,
    in_session: bool,
    in_flight: bool,
    cleared: Vec<u16>,
    volts_base: Option<f64>,
    volts_misses: u64,
    health_base: f64,
    gap_ms: f64,
    volts: Option<Volts>,
    health: bool,
    pending: Pending,
    frame: Option<(f64, Vec<u8>)>,
    events: Vec<Event>,
}

fn check_spec(spec: &GrantSpec, scope: Scope, transport: Transport, require: Option<Require>) -> Result<(), ArmError> {
    let simulated = transport == Transport::Simulator;
    if spec.security == Security::SimKey && !simulated {
        return Err(err("Only a simulator link may be armed to send unlock keys."));
    }
    if require == Some(Require::Simulator) && !simulated {
        return Err(err("This permission is for the simulator, and the link is not one."));
    }
    if require == Some(Require::Adapter) && simulated {
        return Err(err("This permission is for a real adapter, and the link is a simulator."));
    }
    if scope == Scope::Clear {
        match &spec.clear {
            Some(c) if !c.is_empty() => {}
            _ => return Err(err("Nothing to clear: the permission names no module.")),
        }
        if !spec.dids.is_empty() {
            return Err(err("A clear permission cannot also write blocks."));
        }
    } else {
        if spec.clear.is_some() {
            return Err(err("A write permission cannot also clear codes. Use armClear."));
        }
        if spec.dids.is_empty() {
            return Err(err("Nothing to write: the permission names no block."));
        }
    }
    // Stricter than the TypeScript, which has no such checks: a block list that repeats an identifier, or a block longer than the limit, is refused.
    for (i, d) in spec.dids.iter().enumerate() {
        if d.len > MAX_BLOCK_LEN || spec.dids[..i].iter().any(|e| e.did == d.did) {
            return Err(err("The permission lists a block twice, or one that is too long."));
        }
    }
    Ok(())
}

fn build(spec: &GrantSpec, scope: Scope, transport: Transport, o: &ArmOptions, now: f64, health_now: f64) -> Result<ArmedLink, ArmError> {
    check_spec(spec, scope, transport, o.require)?;
    let ttl = o.ttl_ms.unwrap_or(ARM_TTL_MS);
    let restore_ttl = o.restore_ttl_ms.unwrap_or(RESTORE_TTL_MS);
    // No option may lengthen the limits, only shorten them. A bad number (NaN, negative, huge) is refused.
    if !now.is_finite() || !ttl.is_finite() || ttl <= 0.0 || ttl > ARM_TTL_MS {
        return Err(ArmError { kind: ErrKind::RangeError, message: "The time allowed for writing must be a number between 0 and the limit." });
    }
    if !restore_ttl.is_finite() || !(0.0..=RESTORE_TTL_MS).contains(&restore_ttl) {
        return Err(ArmError { kind: ErrKind::RangeError, message: "The put-back time must be a number between 0 and the limit." });
    }
    // A private copy, so nothing the caller does later can widen what was granted.
    let own = spec.clone();
    let grant = OwnGrant { target: own.target, dids: own.dids.clone(), security: own.security, clear: own.clear.clone(), expires_at: now + ttl };
    let r = restore_spec(&own);
    let restore_grant = OwnGrant { target: r.target, dids: r.dids, security: r.security, clear: r.clear, expires_at: now + ttl + restore_ttl };
    let mut link = ArmedLink {
        simulated: transport == Transport::Simulator,
        grant,
        restore_grant,
        scope,
        state: State::Armed,
        cause: None,
        plain: None,
        writes: 0,
        refused: 0,
        misses: 0,
        needs_read_back: None,
        last_write_end: None,
        in_session: false,
        in_flight: false,
        cleared: Vec::new(),
        volts_base: None,
        volts_misses: 0,
        health_base: if o.health { health_now } else { 0.0 },
        gap_ms: o.gap_ms,
        volts: o.volts,
        health: o.health,
        pending: Pending::Idle,
        frame: None,
        events: Vec::new(),
    };
    let blocks = Json::Arr(spec.dids.iter().map(|d| Json::Num(f64::from(d.did))).collect());
    link.log(
        "armed",
        Json::obj(vec![("scope", Json::str(scope.as_str())), ("module", Json::Num(f64::from(spec.target))), ("blocks", blocks), ("ttl_ms", Json::Num(ttl))]),
    );
    link.emit(now);
    Ok(link)
}

/// Arms writing for one job: one module, the listed blocks and bits, a time limit.
pub fn arm(transport: Transport, spec: &GrantSpec, o: &ArmOptions, now: f64, health_now: f64) -> Result<ArmedLink, ArmError> {
    build(spec, Scope::Change, transport, o, now, health_now)
}

/// Arms clearing for one job: the listed modules only, the all-codes group only, each module once.
pub fn arm_clear(transport: Transport, spec: &GrantSpec, o: &ArmOptions, now: f64, health_now: f64) -> Result<ArmedLink, ArmError> {
    build(spec, Scope::Clear, transport, o, now, health_now)
}

/// Permission to put a saved copy back and nothing else.
pub fn arm_restore(transport: Transport, spec: &GrantSpec, o: &ArmOptions, now: f64, health_now: f64) -> Result<ArmedLink, ArmError> {
    build(&restore_spec(spec), Scope::Restore, transport, o, now, health_now)
}

impl ArmedLink {
    pub fn simulated(&self) -> bool {
        self.simulated
    }

    pub fn armed(&self) -> bool {
        self.state == State::Armed
    }

    pub fn module(&self) -> u16 {
        self.grant.target
    }

    pub fn security(&self) -> Security {
        self.grant.security
    }

    /// Everything that happened since the last call, in order: screen updates and journal lines.
    pub fn drain_events(&mut self) -> Vec<Event> {
        std::mem::take(&mut self.events)
    }

    pub fn status(&self, now: f64) -> Status {
        Status {
            state: self.state,
            scope: self.scope,
            target: self.grant.target,
            remaining_ms: if self.state == State::Armed { time_left(self.grant.expires_at, now) } else { 0.0 },
            cause: self.cause,
            plain: self.plain.clone().filter(|p| !p.is_empty()),
            writes: self.writes,
            refused: self.refused,
            keep_alive_misses: self.misses,
        }
    }

    fn emit(&mut self, now: f64) {
        let s = self.status(now);
        self.events.push(Event::Changed(s));
    }

    fn log(&mut self, event: &str, data: Json) {
        self.events.push(Event::Log(event.to_string(), data));
    }

    /// Writing off, now. Idempotent, always allowed. The saved copy can still be put back until `end`.
    pub fn disarm(&mut self, cause: DisarmCause, plain: Option<&str>, now: f64) {
        if self.state != State::Armed {
            return;
        }
        let plain = plain.unwrap_or_else(|| cause.words()).to_string();
        self.state = State::Disarmed;
        self.cause = Some(cause);
        self.plain = Some(plain.clone());
        self.log("disarmed", Json::obj(vec![("cause", Json::str(cause.as_str())), ("plain", Json::Str(plain)), ("writes", Json::Num(self.writes as f64))]));
        self.emit(now);
    }

    /// The job is over. Everything is refused from here, reads included.
    pub fn end(&mut self, now: f64) {
        if self.state == State::Ended {
            return;
        }
        let was = self.state;
        self.state = State::Ended;
        if was == State::Armed {
            self.cause = Some(DisarmCause::Ended);
            self.plain = Some(DisarmCause::Ended.words().to_string());
        }
        self.log("ended", Json::obj(vec![("writes", Json::Num(self.writes as f64)), ("refused", Json::Num(self.refused as f64))]));
        self.emit(now);
    }

    /// Time, drift and the adapter's health, read every frame and every tick.
    fn watch(&mut self, env: &Env) {
        if self.state != State::Armed {
            return;
        }
        // Written so that a clock that is not a number counts as run out.
        if expired(env.now, self.grant.expires_at) {
            return self.disarm(DisarmCause::Expired, None, env.now);
        }
        let said = match &env.drift {
            Drift::None => None,
            Drift::Said(s) if s.is_empty() => None,
            Drift::Said(s) => Some(s.clone()),
            Drift::Threw => Some("A check on the car could not run.".to_string()),
        };
        if let Some(d) = said {
            let plain = format!("{} Writing was switched off.", d);
            return self.disarm(DisarmCause::Drift, Some(&plain), env.now);
        }
        if self.health && env.health - self.health_base > 1.0 {
            self.disarm(DisarmCause::Health, None, env.now);
        }
    }

    fn ended_outcome() -> Step {
        Step::Finished(Outcome::Disarmed(Disarmed { why: DisarmCause::Ended, plain: "The job is over, so nothing more may be sent.".into() }))
    }

    /// One request from a job. Returns what to do first.
    pub fn submit(&mut self, target: f64, data: &[u8], env: &Env) -> Step {
        if self.pending != Pending::Idle {
            return Step::Misuse;
        }
        if self.state == State::Ended {
            return Self::ended_outcome();
        }
        self.frame = Some((target, data.to_vec()));
        // Settle first, then check. Stop, a lost lock or the time limit can arrive while waiting.
        if let Some(end) = self.last_write_end {
            let wait = self.gap_ms - (env.now - end);
            if wait > 0.0 {
                self.pending = Pending::Gap;
                return Step::Sleep { ms: wait };
            }
        }
        self.after_gap(env)
    }

    /// The host has waited.
    pub fn after_sleep(&mut self, env: &Env) -> Step {
        if self.pending != Pending::Gap {
            return Step::Misuse;
        }
        self.pending = Pending::Idle;
        if self.state == State::Ended {
            self.frame = None;
            return Self::ended_outcome();
        }
        self.after_gap(env)
    }

    fn after_gap(&mut self, env: &Env) -> Step {
        let Some((target, data)) = self.frame.clone() else { return Step::Misuse };
        let changes = matches!(data.first(), Some(0x2e | 0x14));
        // The battery is read before every frame that changes the car, in this same sequence. Only while armed:
        // a put-back after a disarm is the way out and is never held back by a low reading.
        if changes && self.state == State::Armed {
            if let Some(v) = self.volts {
                self.in_flight = true;
                self.pending = Pending::Battery { must: true, then_send: true };
                return Step::ReadBattery { target: v.target };
            }
        }
        self.check_and_send(target, &data, env)
    }

    /// The host has read the battery. `raw` is the module's answer or its failure.
    pub fn after_battery(&mut self, raw: Raw, env: &Env) -> Step {
        let Pending::Battery { must, then_send } = self.pending else { return Step::Misuse };
        self.pending = Pending::Idle;
        self.in_flight = false;
        self.apply_battery(raw, must, env);
        if !then_send {
            return Step::Finished(Outcome::Ticked);
        }
        if self.state == State::Ended {
            self.frame = None;
            return Self::ended_outcome();
        }
        let Some((target, data)) = self.frame.clone() else { return Step::Misuse };
        self.check_and_send(target, &data, env)
    }

    fn apply_battery(&mut self, raw: Raw, must: bool, env: &Env) {
        let Some(w) = self.volts else { return };
        let v: Option<f64> = match raw {
            Ok(resp) if resp.len() >= 4 && resp[0] == 0x41 && resp[1] == 0x42 => Some(f64::from(u16::from_be_bytes([resp[2], resp[3]])) / 1000.0),
            _ => None,
        };
        if self.state != State::Armed {
            return;
        }
        let Some(v) = v.filter(|v| v.is_finite()) else {
            self.volts_misses += 1;
            self.log("battery_unreadable", Json::obj(vec![("misses", Json::Num(self.volts_misses as f64))]));
            if must || self.volts_misses >= 2 {
                self.disarm(DisarmCause::Battery, Some("The car's battery could not be read, so writing was switched off."), env.now);
            }
            return;
        };
        self.volts_misses = 0;
        let base = *self.volts_base.get_or_insert(v);
        if v < w.min_volts {
            self.log("battery_low", Json::obj(vec![("volts", Json::Num(v))]));
            let plain = format!("The battery fell to {} V, so writing was switched off.", to_fixed1(v));
            return self.disarm(DisarmCause::Battery, Some(&plain), env.now);
        }
        if base - v > w.sag_volts {
            self.log("battery_sag", Json::obj(vec![("volts", Json::Num(v)), ("from", Json::Num(base))]));
            let plain = format!("The battery dropped from {} V to {} V, so writing was switched off.", to_fixed1(base), to_fixed1(v));
            self.disarm(DisarmCause::Battery, Some(&plain), env.now);
        }
    }

    fn check_and_send(&mut self, target: f64, data: &[u8], env: &Env) -> Step {
        self.frame = None;
        self.watch(env);
        let live = self.state == State::Armed;
        let verdict = {
            let g = if live { &self.grant } else { &self.restore_grant };
            g.decide(target, data, env.now)
        };
        if let Decision::Refuse(r) = verdict {
            self.refused += 1;
            let mut plain = String::new();
            let _ = r.write_plain(&mut plain);
            let service = data.first().map_or(Json::Null, |b| Json::Num(f64::from(*b)));
            self.log("refused", Json::obj(vec![("reason", Json::str(r.reason.as_str())), ("service", service), ("module", Json::Num(target))]));
            // A frame that is never allowed means something upstream is wrong. Writing goes off.
            let cause = if r.reason.as_str() == "expired" { DisarmCause::Expired } else { DisarmCause::Refused };
            self.disarm(cause, Some(&plain), env.now);
            // After a disarm, a change that is not the saved copy is refused because writing is off. Say that.
            let shown = if !live && matches!(r.reason.as_str(), "outside-range" | "clear") { self.plain.clone().unwrap_or(plain) } else { plain };
            return Step::Finished(Outcome::Disarmed(Disarmed { why: self.cause.unwrap_or(DisarmCause::Refused), plain: shown }));
        }
        let is_write = data.first() == Some(&0x2e);
        let is_clear = data.first() == Some(&0x14);
        if is_clear && self.cleared.contains(&(target as u16)) {
            // One try per module, ever, in one arming. Nothing here can ask a module twice.
            self.refused += 1;
            let plain = format!("Module 0x{} was already sent a clear, and a clear is never sent twice.", hex(target));
            self.log("refused", Json::obj(vec![("reason", Json::str("clear-twice")), ("service", Json::Num(20.0)), ("module", Json::Num(target))]));
            self.disarm(DisarmCause::Refused, Some(&plain), env.now);
            return Step::Finished(Outcome::Disarmed(Disarmed { why: DisarmCause::Refused, plain }));
        }
        let did = is_write.then(|| u16::from_be_bytes([data[1], data[2]]));
        // The saved copy going back is always allowed to follow an unverified write: it is the way out of one.
        let put_back = did.is_some_and(|d| self.is_saved_copy(d, data));
        if is_write && !put_back {
            if let Some(n) = self.needs_read_back {
                self.refused += 1;
                let plain = format!("Block 0x{:x} was written and has not been read back, so another write was refused.", n);
                self.log("refused", Json::obj(vec![("reason", Json::str("no-read-back")), ("service", Json::Num(46.0)), ("module", Json::Num(target))]));
                self.disarm(DisarmCause::Refused, Some(&plain), env.now);
                return Step::Finished(Outcome::Disarmed(Disarmed { why: DisarmCause::Refused, plain }));
            }
        }
        self.in_flight = true;
        if is_write {
            self.writes += 1;
            self.needs_read_back = did;
        }
        if is_clear {
            // Counted before the send: a lost reply must still count as a clear that may have happened.
            self.writes += 1;
            self.cleared.push(target as u16);
        }
        self.frame = Some((target, data.to_vec()));
        self.pending = Pending::Send { is_write, is_clear };
        Step::Send { target, data: data.to_vec() }
    }

    /// The host has sent the frame. `raw` is what the car said.
    pub fn after_send(&mut self, raw: Raw, env: &Env) -> Step {
        let Pending::Send { is_write, is_clear } = self.pending else { return Step::Misuse };
        self.pending = Pending::Idle;
        let (target, data) = self.frame.take().unwrap_or((f64::NAN, Vec::new()));
        let out = match raw {
            Err(()) => Outcome::RawFailed,
            Ok(resp) => {
                if !answers(&data, &resp) {
                    Outcome::Mismatch(format!("The reply from 0x{} did not match the request, so it was not trusted.", hex(target)))
                } else {
                    self.learn(target, &data, &resp);
                    Outcome::Replied(resp)
                }
            }
        };
        if is_write || is_clear {
            self.last_write_end = Some(env.now);
        }
        self.in_flight = false;
        Step::Finished(out)
    }

    /// Is this write exactly the saved copy of its block? Then it can only undo, never change.
    fn is_saved_copy(&self, did: u16, data: &[u8]) -> bool {
        // The grant this link was built from, not the one in force: the saved copy is the same in both.
        let Some(g) = self.grant.dids.iter().find(|d| d.did == did) else { return false };
        data.len() == 3 + g.saved.len() && data[3..] == g.saved[..]
    }

    /// Keeps track of the session and of which block still needs reading back.
    fn learn(&mut self, target: f64, data: &[u8], resp: &[u8]) {
        if resp.first() == Some(&0x7f) {
            return;
        }
        let same = target == f64::from(self.grant.target);
        if data.first() == Some(&0x10) && same {
            self.in_session = (data.get(1).copied().unwrap_or(0) & 0x7f) != 0x01;
        }
        if data.first() == Some(&0x22) && same {
            if let Some(n) = self.needs_read_back {
                let did = u16::from_be_bytes([data.get(1).copied().unwrap_or(0), data.get(2).copied().unwrap_or(0)]);
                if did == n {
                    self.needs_read_back = None;
                }
            }
        }
    }

    /// The host's timer fired. Does what the TypeScript `tick` does: check the limits, keep the module's session alive, watch the battery.
    pub fn tick(&mut self, env: &Env) -> Step {
        if self.state == State::Ended {
            return Step::Finished(Outcome::Ticked);
        }
        self.watch(env);
        if self.in_flight {
            return Step::Finished(Outcome::Ticked);
        }
        // Only the settle wait leaves something pending with nothing in flight: the TypeScript queues behind the request.
        if self.pending != Pending::Idle {
            let queued = self.in_session || (self.state == State::Armed && self.volts.is_some());
            return Step::Finished(if queued { Outcome::TickLater } else { Outcome::Ticked });
        }
        if self.in_session {
            self.in_flight = true;
            self.pending = Pending::KeepAlive;
            return Step::SendKeepAlive { target: self.grant.target };
        }
        self.tick_volts()
    }

    fn tick_volts(&mut self) -> Step {
        if self.state == State::Armed {
            if let Some(v) = self.volts {
                self.in_flight = true;
                self.pending = Pending::Battery { must: false, then_send: false };
                return Step::ReadBattery { target: v.target };
            }
        }
        Step::Finished(Outcome::Ticked)
    }

    /// The host has sent the keep-alive.
    pub fn after_keepalive(&mut self, raw: Raw, env: &Env) -> Step {
        if self.pending != Pending::KeepAlive {
            return Step::Misuse;
        }
        self.pending = Pending::Idle;
        let good = match &raw {
            Ok(resp) => answers(&[0x3e, 0x00], resp) && resp[0] != 0x7f,
            Err(()) => false,
        };
        if !good {
            self.misses += 1;
            self.log("keep_alive_missed", Json::obj(vec![("module", Json::Num(f64::from(self.grant.target))), ("misses", Json::Num(self.misses as f64))]));
            self.disarm(DisarmCause::Keepalive, None, env.now);
        }
        self.in_flight = false;
        self.tick_volts()
    }
}
