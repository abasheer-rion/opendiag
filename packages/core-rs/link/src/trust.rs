//! The connection rules added by the link-security work, ported from `packages/core/src/link-trust.ts`: which adapter address may be
//! connected to, which of the computer's networks it is reached on, which answers cannot be from a car, and when the adapter and the
//! car disagree. Pure functions, no sockets. The address book of pinned adapters and the owner's panel stay TypeScript.
//!
//! A link anomaly switches writing off through [`crate::ArmedLink::disarm`] with `DisarmCause::Health` and the anomaly's sentence, as
//! the TypeScript session does.

use crate::js::{num_to_string, string_to_number};

pub const ADAPTER_PORTS: [f64; 2] = [6801.0, 13400.0];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AddressClass {
    LinkLocal,
    Private,
    Loopback,
    Public,
    Invalid,
}

impl AddressClass {
    pub const fn as_str(self) -> &'static str {
        match self {
            AddressClass::LinkLocal => "link-local",
            AddressClass::Private => "private",
            AddressClass::Loopback => "loopback",
            AddressClass::Public => "public",
            AddressClass::Invalid => "invalid",
        }
    }
}

/// `None` when the text is not four dot-separated runs of one to three digits.
fn ipv4_class(h: &str) -> Option<AddressClass> {
    let p: Vec<&str> = h.split('.').collect();
    if p.len() != 4 || p.iter().any(|s| s.is_empty() || s.len() > 3 || !s.bytes().all(|c| c.is_ascii_digit())) {
        return None;
    }
    if p.iter().any(|s| (s.len() > 1 && s.starts_with('0')) || string_to_number(s) > 255.0) {
        return Some(AddressClass::Invalid);
    }
    let a = string_to_number(p[0]);
    let b = string_to_number(p[1]);
    Some(if a == 127.0 {
        AddressClass::Loopback
    } else if a == 169.0 && b == 254.0 {
        AddressClass::LinkLocal
    } else if a == 10.0 || (a == 192.0 && b == 168.0) || (a == 172.0 && (16.0..=31.0).contains(&b)) {
        AddressClass::Private
    } else {
        AddressClass::Public
    })
}

fn zone_char(c: u8) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'~' | b'-')
}

/// Eight 16-bit groups of an IPv6 literal, or `None`. A zone ("%en0") is allowed and ignored.
fn ipv6_groups(h: &str) -> Option<Vec<u16>> {
    let bare = match h.rsplit_once('%') {
        Some((head, zone)) if !zone.is_empty() && zone.bytes().all(zone_char) => head,
        _ => h,
    };
    let halves: Vec<&str> = bare.split("::").collect();
    if halves.len() > 2 {
        return None;
    }
    let take = |s: &str| -> Option<Vec<u16>> {
        if s.is_empty() {
            return Some(Vec::new());
        }
        s.split(':').map(|x| if x.len() > 4 || !x.bytes().all(|c| c.is_ascii_hexdigit()) { None } else { u16::from_str_radix(x, 16).ok() }).collect()
    };
    let head = take(halves[0])?;
    let tail = match halves.get(1) {
        Some(t) => take(t)?,
        None => Vec::new(),
    };
    if halves.len() == 1 {
        return (head.len() == 8).then_some(head);
    }
    if head.len() + tail.len() > 7 {
        return None;
    }
    let mut out = head;
    out.resize(8 - tail.len(), 0);
    out.extend(tail);
    Some(out)
}

/// Which kind of address this literal is. Names are never accepted.
pub fn classify_address(host: &str) -> AddressClass {
    if let Some(v4) = ipv4_class(host) {
        return v4;
    }
    let Some(g) = ipv6_groups(host) else { return AddressClass::Invalid };
    if g[..7].iter().all(|&x| x == 0) && g[7] == 1 {
        AddressClass::Loopback
    } else if (g[0] & 0xffc0) == 0xfe80 {
        AddressClass::LinkLocal
    } else {
        AddressClass::Public
    }
}

#[derive(Clone, Debug)]
pub struct AddressPolicy {
    pub allow_loopback: bool,
    /// `None` means any port (tests and the browser preview).
    pub ports: Option<Vec<f64>>,
}

impl AddressPolicy {
    /// What the shipped app uses.
    pub fn strict() -> AddressPolicy {
        AddressPolicy { allow_loopback: false, ports: Some(ADAPTER_PORTS.to_vec()) }
    }
}

/// Plain reason an address and port may not be used, or `None` when they may.
pub fn address_refusal(host: &str, port: f64, policy: &AddressPolicy) -> Option<String> {
    if !(port.trunc() == port && (1.0..=65535.0).contains(&port)) {
        return Some("that port is not valid".into());
    }
    match classify_address(host) {
        AddressClass::Invalid => Some("an adapter must be given as a number address such as 169.254.1.1, not as a name".into()),
        AddressClass::Public => Some("that address is not on your local network, so it is not an adapter on a cable or a private network".into()),
        AddressClass::Loopback => (!policy.allow_loopback).then(|| "that address is this computer itself, not an adapter".into()),
        _ => match &policy.ports {
            Some(p) if !p.contains(&port) => Some(format!(
                "port {} is not one an ENET or DoIP adapter uses ({})",
                num_to_string(port),
                p.iter().map(|x| num_to_string(*x)).collect::<Vec<_>>().join(" or ")
            )),
            _ => None,
        },
    }
}

#[derive(Clone, Debug)]
pub struct Iface {
    pub name: String,
    pub address: String,
    pub netmask: String,
}

#[derive(Clone, Debug, PartialEq)]
pub enum IfacePick {
    /// Allowed. `Some((local address, interface name))` when the connection must be bound.
    Ok(Option<(String, String)>),
    Refused(String),
}

fn ip4(s: &str) -> f64 {
    s.split('.').fold(0.0, |n, x| n * 256.0 + string_to_number(x))
}

/// JavaScript `ToUint32`.
fn to_u32(x: f64) -> u32 {
    if !x.is_finite() {
        return 0;
    }
    x.trunc().rem_euclid(4_294_967_296.0) as u32
}

/// Which of this computer's networks the adapter is on. Zero matches, or more than one without the owner naming one, is refused.
pub fn pick_interface(host: &str, ifaces: &[Iface], selected: Option<&str>) -> IfacePick {
    if classify_address(host) == AddressClass::Loopback || ipv4_class(host).is_none() {
        return IfacePick::Ok(None);
    }
    let h = to_u32(ip4(host));
    let chosen: Vec<&Iface> = ifaces
        .iter()
        .filter(|i| {
            ipv4_class(&i.address).is_some() && i.address != host && (to_u32(ip4(&i.address)) & to_u32(ip4(&i.netmask))) == (h & to_u32(ip4(&i.netmask)))
        })
        .filter(|i| selected.is_none_or(|s| i.address == s))
        .collect();
    match chosen.len() {
        1 => IfacePick::Ok(Some((chosen[0].address.clone(), chosen[0].name.clone()))),
        0 => IfacePick::Refused(match selected {
            None => format!("none of this Mac's networks is on the same network as {host}. Plug the adapter in with its cable and wait a few seconds"),
            Some(_) => "the network you picked is not on the same network as the adapter".into(),
        }),
        _ => IfacePick::Refused(format!(
            "more than one of this Mac's networks reaches {host} ({}). Unplug the others, or pick one",
            chosen.iter().map(|c| c.name.as_str()).collect::<Vec<_>>().join(", ")
        )),
    }
}

/// An answer that fits the question but cannot be true.
pub fn impossible_reply(req: &[u8], resp: &[u8]) -> Option<&'static str> {
    if resp.is_empty() {
        return Some("empty answer");
    }
    if resp.len() > 4100 {
        return Some("answer larger than any diagnostic frame");
    }
    if resp[0] == 0x7f {
        if resp.len() < 3 || resp[2] == 0x00 {
            return Some("negative answer with no code");
        }
        return None;
    }
    if req.starts_with(&[0x22, 0xf1, 0x90]) && resp.len() == 20 {
        let body = &resp[3..];
        let unset = body.iter().all(|&x| x == 0xff) || body.iter().all(|&x| x == 0x00);
        if !unset && !body.iter().all(|&x| (0x20..=0x7e).contains(&x)) {
            return Some("car number with bytes that are not text");
        }
    }
    None
}

/// The adapter says one car, the car says another. `None` when they agree or the adapter did not say. Car numbers are ASCII.
pub fn identity_mismatch(announced_vin: Option<&str>, vin_from_car: &str) -> Option<&'static str> {
    let a = announced_vin?;
    (a.to_uppercase() != vin_from_car.to_uppercase())
        .then_some("The adapter announced a different car number than the car itself gave. It may be a different device answering.")
}
