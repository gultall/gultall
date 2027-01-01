//! Ethernet/IPv4, ARP and a DHCP-only UDP endpoint.
use super::{Ip, Mac, Reply, SECOND, Tx};
use core::{fmt, net::Ipv4Addr};
const ALL: u32 = u32::MAX;
const BROADCAST: Mac = [255; 6];
const NEVER: u64 = u64::MAX;
fn short(b: &[u8]) -> u16 {
    u16::from_be_bytes(b[..2].try_into().unwrap())
}
fn long(b: &[u8]) -> u32 {
    u32::from_be_bytes(b[..4].try_into().unwrap())
}
fn put(b: &mut [u8], n: u32) {
    b[..4].copy_from_slice(&n.to_be_bytes())
}
fn ip(n: u32) -> Ip {
    let mut a = [0; 16];
    put(&mut a, n);
    a
}
pub(super) fn unicast(a: [u8; 4]) -> bool {
    matches!(a[0],1..=126|128..=223)
}
fn usable(n: u32) -> bool {
    unicast(n.to_be_bytes())
}
fn checksum(parts: &[&[u8]]) -> u16 {
    let mut sum = 0u32;
    for b in parts {
        for p in b.chunks(2) {
            sum += u32::from(p[0]) * 256 + u32::from(*p.get(1).unwrap_or(&0))
        }
    }
    while sum > 65535 {
        sum = (sum & 65535) + (sum >> 16)
    }
    !(sum as u16)
}
fn udp_check(b: &[u8]) -> u16 {
    checksum(&[&b[26..34], &[0, 17], &b[38..40], &b[34..]])
}
fn header(b: &mut [u8], src: Mac, dst: Mac, from: u32, to: u32, proto: u8) {
    b[..6].copy_from_slice(&dst);
    b[6..12].copy_from_slice(&src);
    b[12..16].copy_from_slice(&[8, 0, 0x45, 0]);
    let n = (b.len() - 14) as u16;
    b[16..18].copy_from_slice(&n.to_be_bytes());
    b[22] = 64;
    b[23] = proto;
    put(&mut b[26..], from);
    put(&mut b[30..], to);
    let c = checksum(&[&b[14..34]]);
    b[24..26].copy_from_slice(&c.to_be_bytes());
}
fn icmp(b: &mut [u8], send: &mut Tx<'_>) -> bool {
    let c = checksum(&[&b[34..]]);
    b[36..38].copy_from_slice(&c.to_be_bytes());
    send(b)
}
#[derive(Clone, Copy, Default)]
struct Lease {
    addr: u32,
    mask: u32,
    router: u32,
    server: u32,
    dns: [u32; 3],
    seconds: u32,
    t1: u64,
    t2: u64,
    end: u64,
}
impl Lease {
    fn local(&self, n: u32) -> bool {
        (n ^ self.addr) & self.mask == 0
    }
    fn host(&self, n: u32) -> bool {
        usable(n)
            && (!self.local(n)
                || self.mask >= ALL - 1
                || (n & !self.mask != 0 && n | self.mask != ALL))
    }
    fn hop(&self, n: u32) -> Option<u32> {
        if !self.host(n) || n == self.addr {
            return None;
        }
        if self.local(n) {
            Some(n)
        } else {
            (self.router != 0).then_some(self.router)
        }
    }
}
#[derive(Clone, Copy, PartialEq)]
enum Phase {
    Start,
    Selecting,
    Requesting,
    Probing,
    Bound,
    Renewing,
    Rebinding,
    Decline,
}
use Phase::*;
#[derive(Clone, Copy)]
pub(super) struct Snapshot {
    phase: Phase,
    lease: Option<Lease>,
    error: Option<&'static str>,
}
impl Snapshot {
    pub(super) fn write(&self, out: &mut impl fmt::Write) -> fmt::Result {
        let name = match self.phase {
            Start => "starting",
            Selecting => "selecting",
            Requesting => "requesting",
            Probing => "probing",
            Bound => "bound",
            Renewing => "renewing",
            Rebinding => "rebinding",
            Decline => "declining",
        };
        write!(out, r#"{{"state":"{name}","last_error":"#)?;
        if let Some(e) = self.error {
            write!(out, "\"{e}\"")?
        } else {
            out.write_str("null")?
        }
        if let Some(l) = self.lease {
            write!(
                out,
                r#","address":"{}","prefix":{},"server":"{}","gateway":"#,
                Ipv4Addr::from(l.addr),
                l.mask.count_ones(),
                Ipv4Addr::from(l.server)
            )?;
            if l.router != 0 {
                write!(out, "\"{}\"", Ipv4Addr::from(l.router))?
            } else {
                out.write_str("null")?
            }
            out.write_str(",\"dns\":[")?;
            let mut sep = "";
            for n in l.dns.into_iter().filter(|n| *n != 0) {
                write!(out, "{sep}\"{}\"", Ipv4Addr::from(n))?;
                sep = ","
            }
            if l.seconds == ALL {
                out.write_str(
                    r#"],"infinite_lease":true,"lease_seconds":null,"expires_at_ns":null"#,
                )?
            } else {
                write!(
                    out,
                    r#"],"infinite_lease":false,"lease_seconds":{},"expires_at_ns":{}"#,
                    l.seconds, l.end
                )?
            }
        }
        out.write_str("}")
    }
}
#[derive(Default, Clone, Copy)]
struct Neighbor {
    addr: u32,
    mac: Mac,
    due: u64,
    tries: u8,
}
pub(super) struct Ipv4 {
    mac: Mac,
    state: Snapshot,
    candidate: Lease,
    xid: u32,
    due: u64,
    tries: u8,
    requested: Option<u64>,
    blocked: Option<u64>,
    neighbors: [Neighbor; 16],
    reply_at: u64,
    // One best-effort inbound reply can wait for ARP without pinning RX.
    reply: [u8; 1514],
    pending: Option<(usize, u32, u64)>,
}
impl Ipv4 {
    pub(super) fn new(mac: Mac) -> Self {
        Self {
            mac,
            state: Snapshot {
                phase: Start,
                lease: None,
                error: None,
            },
            candidate: Lease::default(),
            xid: 0,
            due: 0,
            tries: 0,
            requested: None,
            blocked: None,
            neighbors: [Neighbor::default(); 16],
            reply_at: 0,
            reply: [0; 1514],
            pending: None,
        }
    }
    pub(super) fn snapshot(&self) -> Snapshot {
        self.state
    }
    fn restart(&mut self, now: u64, error: &'static str) {
        *self = Self::new(self.mac);
        self.state.error = Some(error);
        self.due = now.saturating_add(SECOND)
    }
    fn phase(&mut self, p: Phase, now: u64) {
        self.state.phase = p;
        self.due = now;
        self.tries = 0;
        self.requested = None;
        self.blocked = None
    }
    fn live(&self, now: u64) -> Option<Lease> {
        self.state.lease.filter(|l| now < l.end)
    }
    pub(super) fn route(&self, now: u64, dst: Ip) -> Option<(Ip, Ip)> {
        let l = self.live(now)?;
        Some((ip(l.addr), ip(l.hop(long(&dst))?)))
    }
    fn arp(&self, from: u32, to: u32, reply: Option<Mac>, send: &mut Tx<'_>) -> bool {
        let mut b = [0; 42];
        b[..6].copy_from_slice(&reply.unwrap_or(BROADCAST));
        b[6..12].copy_from_slice(&self.mac);
        b[12..22].copy_from_slice(&[
            8,
            6,
            0,
            1,
            8,
            0,
            6,
            4,
            0,
            if reply.is_some() { 2 } else { 1 },
        ]);
        b[22..28].copy_from_slice(&self.mac);
        put(&mut b[28..], from);
        if let Some(mac) = reply {
            b[32..38].copy_from_slice(&mac)
        }
        put(&mut b[38..], to);
        send(&b)
    }
    fn slot(&self, n: u32) -> usize {
        self.neighbors
            .iter()
            .position(|e| e.addr == n)
            .unwrap_or_else(|| {
                self.neighbors
                    .iter()
                    .enumerate()
                    .min_by_key(|(_, e)| e.due)
                    .unwrap()
                    .0
            })
    }
    pub(super) fn resolve(&mut self, now: u64, next: Ip, send: &mut Tx<'_>) -> Result<Mac, i64> {
        let l = self.live(now).ok_or(-101)?;
        let addr = long(&next);
        let i = self.slot(addr);
        let e = self.neighbors[i];
        let mut tries = 0;
        if e.addr == addr {
            if now < e.due {
                return if e.mac == [0; 6] { Err(-11) } else { Ok(e.mac) };
            }
            if e.tries >= 3 {
                self.neighbors[i] = Neighbor::default();
                return Err(-110);
            }
            tries = e.tries;
        }
        if self.arp(l.addr, addr, None, send) {
            self.neighbors[i] = Neighbor {
                addr,
                mac: [0; 6],
                tries: tries + 1,
                due: now.saturating_add(SECOND),
            }
        }
        Err(-11)
    }
    pub(super) fn echo(
        &self,
        src: Ip,
        dst: Ip,
        mac: Mac,
        token: [u8; 12],
        send: &mut Tx<'_>,
    ) -> bool {
        let mut b = [0; 50];
        header(&mut b, self.mac, mac, long(&src), long(&dst), 1);
        b[34] = 8;
        b[38..].copy_from_slice(&token);
        icmp(&mut b, send)
    }
    fn dhcp(&mut self, now: u64, send: &mut Tx<'_>) -> bool {
        let phase = self.state.phase;
        let l = self.candidate;
        let mut b = [0; 342];
        let from = self.live(now).map_or(0, |a| a.addr);
        let (mac, to) = if phase == Renewing {
            let Some(n) = l.hop(l.server) else {
                return false;
            };
            let Ok(mac) = self.resolve(now, ip(n), send) else {
                return false;
            };
            (mac, l.server)
        } else {
            (BROADCAST, ALL)
        };
        header(&mut b, self.mac, mac, from, to, 17);
        b[34..40].copy_from_slice(&[0, 68, 0, 67, 1, 52]);
        let d = &mut b[42..];
        d[..3].copy_from_slice(&[1, 1, 6]);
        put(&mut d[4..], self.xid);
        if from == 0 {
            d[10] = 128
        } else {
            put(&mut d[12..], from)
        }
        d[28..34].copy_from_slice(&self.mac);
        d[236..249].copy_from_slice(&[
            99,
            130,
            83,
            99,
            53,
            1,
            match phase {
                Selecting => 1,
                Decline => 4,
                _ => 3,
            },
            61,
            7,
            1,
            self.mac[0],
            self.mac[1],
            self.mac[2],
        ]);
        d[249..252].copy_from_slice(&self.mac[3..]);
        let mut i = 252;
        if matches!(phase, Requesting | Decline) {
            d[i..i + 2].copy_from_slice(&[50, 4]);
            put(&mut d[i + 2..], l.addr);
            d[i + 6..i + 8].copy_from_slice(&[54, 4]);
            put(&mut d[i + 8..], l.server);
            i += 12
        }
        d[i..i + 9].copy_from_slice(&[55, 6, 1, 3, 6, 51, 58, 59, 255]);
        let c = udp_check(&b);
        b[40..42].copy_from_slice(&if c == 0 { 65535 } else { c }.to_be_bytes());
        send(&b)
    }
    pub(super) fn tick(&mut self, now: u64, entropy: Option<u64>, send: &mut Tx<'_>) -> u64 {
        let jitter = entropy.unwrap_or(0) % SECOND;
        if let Some(l) = self.state.lease {
            if now >= l.end {
                self.restart(now, "lease expired")
            } else if now >= l.t2 && self.state.phase != Rebinding {
                self.phase(Rebinding, now)
            } else if now >= l.t1 && self.state.phase == Bound && now >= self.due {
                if let Some(n) = entropy {
                    self.xid = n as u32;
                    self.phase(Renewing, now)
                } else {
                    self.state.error = Some("entropy unavailable");
                    self.due = now.saturating_add(SECOND)
                }
            }
        }
        if self.state.phase == Probing && now >= self.candidate.end {
            self.restart(now, "candidate expired")
        }
        if now >= self.due {
            let phase = self.state.phase;
            match phase {
                Start => {
                    if let Some(n) = entropy {
                        self.xid = n as u32;
                        self.phase(Selecting, now.saturating_add(jitter))
                    } else {
                        self.restart(now, "entropy unavailable")
                    }
                }
                Probing => {
                    let a = self.candidate.addr;
                    if self.tries == 3 {
                        self.bind();
                        self.arp(a, a, None, send);
                    } else if self.blocked.is_some_and(|d| d <= now) {
                        self.restart(now, "probe TX timeout")
                    } else if self.arp(0, a, None, send) {
                        self.blocked = None;
                        self.tries += 1;
                        self.due = now.saturating_add(if self.tries == 3 {
                            2 * SECOND
                        } else {
                            SECOND + jitter
                        });
                    } else {
                        let limit = *self.blocked.get_or_insert(now.saturating_add(5 * SECOND));
                        self.due = limit.min(now.saturating_add(10_000_000));
                    }
                }
                Bound => (),
                Requesting if self.tries >= 5 => self.restart(now, "request timeout"),
                Decline => {
                    if self.dhcp(now, send) {
                        self.restart(now, "address conflict");
                        self.due = now.saturating_add(10 * SECOND)
                    } else {
                        self.due = now.saturating_add(SECOND)
                    }
                }
                _ => {
                    if self.dhcp(now, send) {
                        if phase != Selecting {
                            self.requested.get_or_insert(now);
                        }
                        self.due = now.saturating_add((SECOND << self.tries.min(6)) + jitter);
                        self.tries = self.tries.saturating_add(1)
                    } else {
                        self.due = now.saturating_add(SECOND)
                    }
                }
            }
        }
        let retry = self.retry_reply(now, send);
        retry.min(self.due).min(match self.state.phase {
            Probing => self.candidate.end,
            Renewing => self.candidate.t2,
            Rebinding => self.candidate.end,
            Bound => self.candidate.t2,
            _ => NEVER,
        })
    }
    fn retry_reply(&mut self, now: u64, send: &mut Tx<'_>) -> u64 {
        let Some((len, hop, until)) = self.pending.take() else {
            return NEVER;
        };
        let from = long(&self.reply[26..]);
        let to = long(&self.reply[30..]);
        if now >= until || self.route(now, ip(to)) != Some((ip(from), ip(hop))) {
            return NEVER;
        }
        match self.resolve(now, ip(hop), send) {
            Ok(mac) => {
                self.reply[..6].copy_from_slice(&mac);
                icmp(&mut self.reply[..len], send);
            }
            Err(-11) => {
                self.pending = Some((len, hop, until));
                return until.min(now.saturating_add(SECOND));
            }
            _ => {}
        }
        NEVER
    }
    fn bind(&mut self) {
        self.state.lease = Some(self.candidate);
        self.state.error = None;
        self.phase(Bound, self.candidate.t1)
    }
    fn offer(&mut self, now: u64, dst: u32, d: &[u8]) -> Result<(), ()> {
        let p = self.state.phase;
        if !matches!(p, Selecting | Requesting | Renewing | Rebinding)
            || d.len() < 241
            || d[..3] != [2, 1, 6]
            || long(&d[4..]) != self.xid
            || d[28..34] != self.mac
            || d[236..240] != [99, 130, 83, 99]
        {
            return Err(());
        }
        // Ignore unsolicited replies, including while TX is blocked.
        if self.tries == 0 {
            return Err(());
        }
        let mut l = Lease {
            addr: long(&d[16..]),
            ..Default::default()
        };
        let (mut kind, mut t1, mut t2) = (0, 0, 0);
        let mut seen = 0u64;
        let mut options = &d[240..];
        loop {
            let (&tag, rest) = options.split_first().ok_or(())?;
            options = rest;
            if tag == 255 {
                break;
            }
            if tag == 0 {
                continue;
            }
            let (&len, rest) = rest.split_first().ok_or(())?;
            let (v, tail) = rest.split_at_checked(len as usize).ok_or(())?;
            options = tail;
            if !matches!(tag, 1 | 3 | 6 | 51 | 53 | 54 | 58 | 59) {
                continue;
            }
            if seen & (1 << tag) != 0 {
                return Err(());
            }
            seen |= 1 << tag;
            match (tag, v.len()) {
                (53, 1) => kind = v[0],
                (54, 4) => l.server = long(v),
                (51, 4) => l.seconds = long(v),
                (1, 4) => l.mask = long(v),
                (58, 4) => t1 = long(v),
                (59, 4) => t2 = long(v),
                (3 | 6, n) if n > 0 && n % 4 == 0 => {
                    if tag == 3 {
                        l.router = long(v)
                    } else {
                        for (a, b) in l.dns.iter_mut().zip(
                            v.as_chunks::<4>()
                                .0
                                .iter()
                                .map(|a| long(a))
                                .filter(|a| usable(*a)),
                        ) {
                            *a = b
                        }
                    }
                }
                _ => return Err(()),
            }
        }
        if !usable(l.server)
            || matches!(p, Requesting | Renewing) && l.server != self.candidate.server
        {
            return Err(());
        }
        if kind == 6 && p != Selecting && (dst == ALL || dst == self.candidate.addr) {
            self.restart(now, "NAK");
            return Ok(());
        }
        if kind != if p == Selecting { 2 } else { 5 }
            || dst != ALL && dst != l.addr
            || p == Requesting && l.addr != self.candidate.addr
            || l.mask == 0
            || !(!l.mask).wrapping_add(1).is_power_of_two()
            || !l.host(l.addr)
            || l.seconds == 0
        {
            return Err(());
        }
        if !l.local(l.router) || !l.host(l.router) || l.router == l.addr {
            l.router = 0
        }
        // An OFFER describes terms. Only a transmitted REQUEST starts the
        // lease clock, regardless of how long discovery has been retrying.
        if p == Selecting {
            self.candidate = l;
            self.phase(Requesting, now);
            return Ok(());
        }
        let anchor = self.requested.ok_or(())?;
        let span = u64::from(l.seconds) * SECOND;
        let at = |n| {
            if l.seconds == ALL {
                NEVER
            } else {
                anchor.saturating_add(n)
            }
        };
        l.end = at(span);
        if l.end <= now {
            return Err(());
        }
        if 0 < t1 && t1 < t2 && t2 < l.seconds {
            l.t1 = at(u64::from(t1) * SECOND);
            l.t2 = at(u64::from(t2) * SECOND)
        } else {
            l.t1 = at(span / 2);
            l.t2 = at(span / 8 * 7)
        }
        self.candidate = l;
        if self.live(now).is_some_and(|a| a.addr == l.addr) {
            self.bind()
        } else {
            self.state.lease = None;
            self.neighbors.fill(Neighbor::default());
            self.phase(Probing, now.saturating_add(u64::from(self.xid) % SECOND))
        }
        Ok(())
    }
    pub(super) fn receive(
        &mut self,
        now: u64,
        b: &[u8],
        send: &mut Tx<'_>,
    ) -> Result<Option<Reply>, ()> {
        if !(42..=1514).contains(&b.len()) || b[..6] != self.mac && b[..6] != BROADCAST {
            return Err(());
        }
        let mac: Mac = b[6..12].try_into().unwrap();
        if b[13] == 6 {
            if b[14..21] != [0, 1, 8, 0, 6, 4, 0] || !matches!(b[21], 1 | 2) || b[22..28] != mac {
                return Err(());
            }
            let from = long(&b[28..]);
            let to = long(&b[38..]);
            let conflict = |a| from == a || from == 0 && to == a && b[21] == 1;
            if self.state.phase == Probing
                && now < self.candidate.end
                && conflict(self.candidate.addr)
            {
                self.phase(Decline, now);
                return Ok(None);
            }
            if let Some(l) = self.live(now) {
                if from == l.addr {
                    self.restart(now, "address conflict");
                    return Ok(None);
                }
                if to == l.addr && (b[21] == 1 || b[32..38] == self.mac) {
                    if l.local(from) && l.host(from) {
                        let i = self.slot(from);
                        self.neighbors[i] = Neighbor {
                            addr: from,
                            mac,
                            due: now.saturating_add(60 * SECOND),
                            tries: 0,
                        };
                    }
                    if b[21] == 1 && (from == 0 || l.host(from)) {
                        self.arp(l.addr, from, Some(mac), send);
                    }
                }
            }
            return Ok(None);
        }
        let b = b.get(..14 + usize::from(short(&b[16..]))).ok_or(())?;
        if b.len() < 42
            || b[14] != 0x45
            || short(&b[20..]) & 0xbfff != 0
            || b[22] == 0
            || checksum(&[&b[14..34]]) != 0
        {
            return Err(());
        }
        let src = long(&b[26..]);
        let dst = long(&b[30..]);
        if b[23] == 17
            && b[34..38] == [0, 67, 0, 68]
            && usize::from(short(&b[38..])) == b.len() - 34
            && (short(&b[40..]) == 0 || udp_check(b) == 0)
        {
            self.offer(now, dst, &b[42..])?;
            return Ok(None);
        }
        let l = self.live(now).ok_or(())?;
        if b[..6] != self.mac
            || dst != l.addr
            || b[23] != 1
            || b[35] != 0
            || checksum(&[&b[34..]]) != 0
        {
            return Err(());
        }
        let hop = l.hop(src).ok_or(())?;
        match b[34] {
            0 if b.len() == 50 => Ok(Some(Reply {
                src: ip(src),
                dst: ip(dst),
                ttl: b[22],
                token: b[38..].try_into().unwrap(),
            })),
            8 if now >= self.reply_at => {
                self.reply_at = now.saturating_add(SECOND / 100);
                if self.pending.is_some() {
                    return Err(());
                }
                let out = &mut self.reply[..b.len()];
                out[..38].fill(0);
                header(out, self.mac, [0; 6], dst, src, 1);
                out[38..].copy_from_slice(&b[38..]);
                self.pending = Some((b.len(), hop, now.saturating_add(2 * SECOND)));
                self.retry_reply(now, send);
                Ok(None)
            }
            _ => Err(()),
        }
    }
}

#[cfg(test)]
#[path = "ipv4/tests.rs"]
pub(super) mod tests;
