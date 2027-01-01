//! Bounded IPv6 host. A single NIC worker owns all mutable state. Every
//! deadline uses the same injected monotonic ns clock as the echo worker.
mod dhcp;
mod nd;
mod wire;
use super::Reply;
use core::{fmt, net::Ipv6Addr};
use dhcp::Dhcp;
use wire::*;

type Ip = [u8; 16];
type Mac = [u8; 6];
type SendFrame<'a> = &'a mut dyn FnMut(&[u8]) -> bool;

const SEC: u64 = 1_000_000_000;
const RETRY: u64 = 10_000_000;
const NEVER: u64 = u64::MAX;
const ZERO: Ip = [0; 16];
const LINK: usize = 0;
const MANAGED: usize = 1;
const SLAAC: usize = 2;
const WATCHDOG: u64 = 5 * SEC;

// Budget limits an interface to four autonomous prefixes plus independent
// link-local and IA_NA slots. This bounds multicast joins and report size.
#[derive(Clone, Copy, Default)]
struct Address {
    ip: Ip,
    valid: u64,
    preferred: u64,
    submitted: bool,
    dad: u64,
    abandon: u64,
    report: u64,
}
impl Address {
    fn tentative(ip: Ip, now: u64, preferred: u64, valid: u64) -> Self {
        Self {
            ip,
            valid,
            preferred,
            submitted: false,
            dad: now,
            abandon: now.saturating_add(WATCHDOG),
            report: now,
        }
    }
    fn usable(&self, now: u64) -> bool {
        self.valid > now && self.dad == NEVER
    }
}
#[derive(Clone, Copy, Default)]
struct Entry {
    ip: Ip,
    length: u8,
    until: u64,
}

fn update(list: &mut [Entry], now: u64, item: Entry) {
    let i = list
        .iter()
        .position(|e| e.ip == item.ip && e.length == item.length)
        .or_else(|| list.iter().position(|e| e.until <= now));
    if let Some(i) = i {
        list[i] = item;
    }
}
fn until(now: u64, seconds: u32) -> u64 {
    if seconds == u32::MAX {
        NEVER
    } else {
        now.saturating_add(u64::from(seconds) * SEC)
    }
}

#[derive(Clone, Copy)]
pub(super) struct Snapshot {
    now: u64,
    addresses: [Address; 6],
    routers: [Entry; 2],
    prefixes: [Entry; 4],
    dns: [Entry; 4],
    dhcp: &'static str,
    error: Option<&'static str>,
}
fn deadline(out: &mut impl fmt::Write, n: u64) -> fmt::Result {
    if n == NEVER {
        out.write_str("null")
    } else {
        write!(out, "{n}")
    }
}
impl Snapshot {
    pub(super) fn write(&self, out: &mut impl fmt::Write) -> fmt::Result {
        let state = if self.addresses[1..].iter().any(|a| a.usable(self.now)) {
            "configured"
        } else if self.addresses[LINK].usable(self.now) {
            "link-local"
        } else {
            "configuring"
        };
        write!(
            out,
            r#"{{"state":"{state}","dhcp":"{}","last_error":"#,
            self.dhcp
        )?;
        if let Some(s) = self.error {
            write!(out, r#""{s}""#)?;
        } else {
            out.write_str("null")?;
        }
        let mut sep = "";
        out.write_str(r#","addresses":["#)?;
        for (i, a) in self
            .addresses
            .iter()
            .enumerate()
            .filter(|(_, a)| a.usable(self.now))
        {
            let origin = match i {
                LINK => "link-local",
                MANAGED => "dhcpv6",
                _ => "slaac",
            };
            write!(
                out,
                r#"{sep}{{"address":"{}","origin":"{origin}","preferred_until_ns":"#,
                Ipv6Addr::from(a.ip)
            )?;
            deadline(out, a.preferred)?;
            out.write_str(r#","valid_until_ns":"#)?;
            deadline(out, a.valid)?;
            out.write_char('}')?;
            sep = ",";
        }
        for (label, list) in [
            ("prefixes", &self.prefixes[..]),
            ("routers", &self.routers[..]),
            ("dns", &self.dns[..]),
        ] {
            write!(out, r#"],"{label}":["#)?;
            sep = "";
            for e in list.iter().filter(|e| e.until > self.now) {
                if label == "dns" {
                    write!(out, r#"{sep}"{}""#, Ipv6Addr::from(e.ip))?;
                } else {
                    write!(out, r#"{sep}{{"address":"{}","#, Ipv6Addr::from(e.ip))?;
                    if label == "prefixes" {
                        write!(out, r#""length":{},"#, e.length)?;
                    }
                    out.write_str(r#""expires_at_ns":"#)?;
                    deadline(out, e.until)?;
                    out.write_char('}')?;
                }
                sep = ",";
            }
        }
        out.write_str("]}")
    }
}

#[derive(Default, Clone, Copy)]
struct Neighbor {
    ip: Ip,
    mac: Mac,
    next: u64,
    tries: u8,
}

// A single best-effort unresolved reply is enough to answer a fresh
// challenge on an empty cache. Never evict a locally initiated request.
struct Pending {
    src: Ip,
    dst: Ip,
    hop: Ip,
    deadline: u64,
    n: usize,
    data: [u8; 1460],
}

pub(super) struct Ipv6 {
    pending: Option<Pending>,
    mac: Mac,
    state: Snapshot,
    dhcp: Dhcp,
    local_retry: u64,
    rs: u64,
    rs_sent: u8,
    mtu: u32,
    neighbors: [Neighbor; 8],
    echo_window: u64,
    echo_count: u8,
}

impl Ipv6 {
    pub(super) fn new(mac: Mac, id: u64) -> Self {
        Self {
            mac,
            pending: None,
            state: Snapshot {
                now: 0,
                addresses: Default::default(),
                routers: Default::default(),
                prefixes: Default::default(),
                dns: Default::default(),
                dhcp: "idle",
                error: None,
            },
            dhcp: Dhcp::new(mac, id),
            local_retry: 0,
            rs: NEVER,
            rs_sent: 0,
            mtu: 1500,
            neighbors: Default::default(),
            echo_window: 0,
            echo_count: 0,
        }
    }
    pub(super) fn snapshot(&self) -> Snapshot {
        Snapshot {
            dhcp: self.dhcp.name(),
            ..self.state
        }
    }
    fn assigned(&self, now: u64, ip: Ip) -> bool {
        self.state
            .addresses
            .iter()
            .any(|a| a.usable(now) && a.ip == ip)
    }
    fn group(&self, now: u64, dst: Ip) -> bool {
        dst == ALL
            || self
                .state
                .addresses
                .iter()
                .any(|a| a.valid > now && solicited(a.ip) == dst)
    }
    fn next_hop(&self, now: u64, dst: Ip) -> Option<Ip> {
        if local(dst)
            || self
                .state
                .prefixes
                .iter()
                .any(|e| e.until > now && common(e.ip, dst) >= e.length.into())
        {
            Some(dst)
        } else {
            self.state
                .routers
                .iter()
                .find(|r| r.until > now)
                .map(|r| r.ip)
        }
    }
    pub(super) fn route(&self, now: u64, dst: Ip) -> Option<(Ip, Ip)> {
        if !unicast(dst) {
            return None;
        }
        let next = self.next_hop(now, dst)?;
        self.state
            .addresses
            .iter()
            .filter(|a| a.usable(now) && local(a.ip) == local(dst))
            .max_by_key(|a| (a.ip == dst, a.preferred > now, common(a.ip, dst)))
            .map(|a| (a.ip, next))
    }
    pub(super) fn echo(
        &self,
        src: Ip,
        dst: Ip,
        mac: Mac,
        token: [u8; 12],
        send: SendFrame<'_>,
    ) -> bool {
        let mut data = [0; 16];
        data[0] = 128;
        data[4..].copy_from_slice(&token);
        Frame {
            src,
            dst,
            from: self.mac,
            to: mac,
        }
        .send(64, 58, &data, send)
    }

    pub(super) fn tick(&mut self, now: u64, entropy: Option<u64>, send: SendFrame<'_>) -> u64 {
        self.state.now = now;
        let mut next = NEVER;
        for list in [
            &self.state.routers[..],
            &self.state.prefixes[..],
            &self.state.dns[..],
        ] {
            for item in list.iter().filter(|e| e.until > now) {
                next = next.min(item.until);
            }
        }
        for n in self
            .neighbors
            .iter()
            .filter(|n| n.mac == [0; 6] && n.next > now)
        {
            next = next.min(n.next);
        }
        if self.state.addresses[LINK].valid == 0 && now >= self.local_retry {
            if let Some(random) = entropy.filter(|v| *v != 0 && *v != u64::MAX) {
                let mut ip = ZERO;
                ip[..2].copy_from_slice(&[0xfe, 0x80]);
                ip[8..].copy_from_slice(&random.to_be_bytes());
                self.state.addresses[LINK] = Address::tentative(ip, now, NEVER, NEVER);
                self.local_retry = NEVER;
            } else {
                self.state.error = Some("entropy unavailable");
                self.local_retry = now.saturating_add(SEC);
            }
        }
        let link = self.state.addresses[LINK];
        let src = if link.usable(now) { link.ip } else { ZERO };
        for (i, a) in self.state.addresses.iter_mut().enumerate() {
            if a.valid == 0 {
                continue;
            }
            if a.valid <= now || (!a.submitted && now >= a.abandon) {
                if !a.submitted && now >= a.abandon {
                    self.state.error = Some("DAD timed out");
                    // Reacquire autonomous prefixes with fresh lifetimes.
                    if i >= SLAAC {
                        self.rs = now.saturating_add(SEC);
                        self.rs_sent = 0;
                    }
                }
                if i == LINK {
                    self.local_retry = now.saturating_add(SEC);
                }
                if i == MANAGED {
                    self.state.dns[2..].fill(Entry::default());
                    self.dhcp.restart(now);
                }
                *a = Address::default();
                continue;
            }
            if a.report <= now {
                // MLDv2 current-state record for this solicited-node group.
                let mut mld = [0; 28];
                mld[0] = 143;
                mld[7] = 1;
                mld[8] = 2; // MODE_IS_EXCLUDE, empty source list
                mld[12..].copy_from_slice(&solicited(a.ip));
                let mut dst = ALL;
                dst[15] = 22;
                let frame = Frame {
                    src,
                    dst,
                    from: self.mac,
                    to: multicast(dst),
                };
                a.report = if frame.send(1, 58, &mld, send) {
                    NEVER
                } else {
                    now.saturating_add(RETRY)
                };
            }
            if a.dad <= now {
                if a.submitted {
                    a.dad = NEVER;
                    if i == LINK {
                        self.rs = now;
                        self.rs_sent = 0;
                    }
                    self.state.error = None;
                } else if nd::solicit(self.mac, ZERO, a.ip, send) {
                    a.submitted = true;
                    a.dad = now.saturating_add(SEC);
                } else {
                    a.dad = now.saturating_add(RETRY).min(a.abandon);
                }
            }
            if a.preferred > now {
                next = next.min(a.preferred);
            }
            next = next.min(a.valid).min(a.dad).min(a.report);
        }
        next = next.min(self.local_retry);
        let link = self.state.addresses[LINK];
        if !link.usable(now) {
            return next;
        }
        if now >= self.rs {
            if self.rs_sent == 3 {
                self.rs = NEVER;
                self.dhcp.router_timeout(now);
            } else {
                let mut data = [0; 16];
                data[0] = 133;
                data[8..10].copy_from_slice(&[1, 1]);
                data[10..].copy_from_slice(&self.mac);
                let frame = Frame {
                    src: link.ip,
                    dst: ROUTERS,
                    from: self.mac,
                    to: multicast(ROUTERS),
                };
                if frame.send(255, 58, &data, send) {
                    self.rs = now.saturating_add(4 * SEC);
                    self.rs_sent += 1;
                } else {
                    self.rs = now.saturating_add(RETRY);
                }
            }
        }
        next.min(self.rs)
            .min(self.dhcp.tick(now, entropy, &mut self.state, send))
            .min(self.retry_reply(now, send))
    }

    fn retry_reply(&mut self, now: u64, send: SendFrame<'_>) -> u64 {
        let Some(p) = self.pending.as_ref() else {
            return NEVER;
        };
        if now >= p.deadline
            || !self.assigned(now, p.src)
            || self.next_hop(now, p.dst) != Some(p.hop)
            || p.n + 40 > self.mtu as usize
        {
            self.pending = None;
            return NEVER;
        }
        match self.resolve(now, p.hop, send) {
            Ok(to) => {
                let p = self.pending.as_ref().unwrap();
                Frame {
                    src: p.src,
                    dst: p.dst,
                    from: self.mac,
                    to,
                }
                .send(64, 58, &p.data[..p.n], send);
            }
            Err(-11) => return self.pending.as_ref().unwrap().deadline,
            Err(_) => {}
        }
        self.pending = None;
        NEVER
    }

    pub(super) fn receive(
        &mut self,
        now: u64,
        frame: &[u8],
        send: SendFrame<'_>,
    ) -> Result<Option<Reply>, ()> {
        if frame.len() < 54 || frame.len() > 1514 || frame[12..14] != [0x86, 0xdd] {
            return Err(());
        }
        let from: Mac = frame[6..12].try_into().unwrap();
        if !mac_ok(from) || from == self.mac {
            return Err(());
        }
        let p = decode(&frame[14..]).ok_or(())?;
        if p.src != ZERO && !unicast(p.src) {
            return Err(());
        }
        if p.dst[0] == 255 {
            if frame[..6] != multicast(p.dst) || !self.group(now, p.dst) {
                return Err(());
            }
        } else if frame[..6] != self.mac || !self.assigned(now, p.dst) {
            return Err(());
        }
        self.state.now = now;
        if p.udp {
            if !unicast(p.src) || !unicast(p.dst) {
                return Err(());
            }
            self.dhcp.receive(now, p.data, &mut self.state)?;
            return Ok(None);
        }
        match p.data[0] {
            130 if p.alert && local(p.src) && p.data.len() >= 24 => {
                let group = addr(p.data, 8);
                // MLDv1 queries have a fixed 24-byte message. A v2 query
                // must contain exactly the advertised source-address list.
                if p.data.len() != 24
                    && (p.data.len() < 28
                        || p.data.len() != 28 + 16 * usize::from(u16_at(p.data, 26)))
                {
                    return Err(());
                }
                if group == ZERO && p.dst != ALL
                    || group != ZERO && (p.dst != group || !self.group(now, group))
                {
                    return Err(());
                }
                for a in &mut self.state.addresses {
                    if group == ZERO || group == solicited(a.ip) {
                        a.report = now;
                    }
                }
            }
            134 if p.hop == 255 => self.advertisement(now, &p, from)?,
            135 | 136 if p.hop == 255 => self.neighbor(now, &p, from, send)?,
            128 if unicast(p.src) && unicast(p.dst) && p.data.len() + 40 <= self.mtu as usize => {
                if now >= self.echo_window {
                    self.echo_window = now.saturating_add(SEC);
                    self.echo_count = 0;
                }
                if self.echo_count >= 32 {
                    return Err(());
                }
                self.echo_count += 1;
                let next = self.next_hop(now, p.src).ok_or(())?;
                let to = match self.resolve(now, next, send) {
                    Ok(to) => to,
                    Err(-11) if self.pending.is_none() => {
                        let pending = self.pending.insert(Pending {
                            src: p.dst,
                            dst: p.src,
                            hop: next,
                            deadline: now.saturating_add(SEC),
                            n: p.data.len(),
                            data: [0; 1460],
                        });
                        pending.data[..p.data.len()].copy_from_slice(p.data);
                        pending.data[0] = 129;
                        return Ok(None);
                    }
                    _ => return Err(()),
                };
                let mut reply = [0; 1460];
                let data = &mut reply[..p.data.len()];
                data.copy_from_slice(p.data);
                data[0] = 129;
                let f = Frame {
                    src: p.dst,
                    dst: p.src,
                    from: self.mac,
                    to,
                };
                if !f.send(64, 58, data, send) {
                    return Err(());
                }
            }
            129 if unicast(p.src) && unicast(p.dst) && p.data.len() == 16 => {
                return Ok(Some(Reply {
                    src: p.src,
                    dst: p.dst,
                    token: p.data[4..].try_into().unwrap(),
                    ttl: p.hop,
                }));
            }
            _ => return Err(()),
        }
        Ok(None)
    }
}
fn common(a: Ip, b: Ip) -> u32 {
    (u128::from_be_bytes(a) ^ u128::from_be_bytes(b)).leading_zeros()
}

#[cfg(test)]
mod tests;
