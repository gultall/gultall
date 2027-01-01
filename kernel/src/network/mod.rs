//! Single worker per NIC with a bounded, IRQ-safe echo mailbox.
mod ipv4;
mod ipv6;
use crate::{
    arch,
    process::now,
    shared::Shared,
    sync::Lock,
    task::{self, Task, WakeBatch},
};
use core::{
    fmt::{self, Write},
    sync::atomic::{AtomicU64, Ordering},
};
pub(crate) const NETWORK_ECHO: u64 = 1;
const ID: u64 = 1;
const SECOND: u64 = 1_000_000_000;
type Ip = [u8; 16];
type Mac = [u8; 6];
type Tx<'a> = dyn FnMut(&[u8]) -> bool + 'a;
struct Reply {
    src: Ip,
    dst: Ip,
    token: [u8; 12],
    ttl: u8,
}

// All three one-second windows commit together under MAIL.
pub(crate) struct Rate(AtomicU64);
impl Rate {
    pub const fn new() -> Self {
        Self(AtomicU64::new(0))
    }
    fn next(&self, stamp: u64, max: u64) -> Result<u64, i64> {
        let base = (stamp / SECOND) << 8;
        let n = self.0.load(Ordering::Relaxed).max(base);
        if n >= base + max { Err(-11) } else { Ok(n + 1) }
    }
}
static RATE: Rate = Rate::new();
type Outcome = Result<(u8, u64), i64>;
struct Probe {
    owner: *mut Task,
    session: u64,
    pid: u64,
    deadline: u64,
    v6: bool,
    dst: Ip,
    token: [u8; 12],
    route: Option<(Ip, Ip)>,
    sent: Option<u64>,
    result: Shared<Lock<Option<Outcome>>>,
}
// SAFETY: the syscall pins its task until it removes its slot under MAIL.
// Worker references never survive unlock.
unsafe impl Send for Probe {}
struct Mail {
    live: Result<(), i64>,
    slots: [Option<Probe>; 16],
}
static MAIL: Lock<Mail> = Lock::new(Mail {
    live: Err(-19),
    slots: [const { None }; 16],
});
// Cancellation and closure serialize with DMA publication. Never acquire
// process or session state locks while holding this gate.
pub(crate) fn barrier<T>(f: impl FnOnce() -> T) -> T {
    let _guard = MAIL.lock();
    f()
}
fn authorized(t: &Task) -> bool {
    t.space.network_permissions & NETWORK_ECHO != 0
        && t.space.login_links.admitted()
        && t.space
            .login
            .as_ref()
            .is_some_and(|s| s.active() && s.signed_in() && !s.maintenance())
}
fn entropy() -> Option<u64> {
    arch::hardware_entropy()
        .ok()
        .map(|b| u64::from_ne_bytes(b[..8].try_into().unwrap()))
}
pub(crate) fn echo(t: &Task, address: u64) -> Result<u64, i64> {
    if !authorized(t) {
        return Err(-13);
    }
    let start = now();
    let mut b = [0; 48];
    {
        let vm = t.space.resident().map_err(|_| -125)?;
        vm.read(address, &mut b).map_err(|_| -14)?;
        vm.writable(address, 48).map_err(|_| -14)?;
    }
    let word = |i| u32::from_ne_bytes(b[i..i + 4].try_into().unwrap());
    let interface = u64::from_ne_bytes(b[8..16].try_into().unwrap());
    let dst: Ip = b[16..32].try_into().unwrap();
    let ms = word(32);
    if word(0) != 1 || !(1..=60000).contains(&ms) || b[38..] != [0; 10] {
        return Err(-22);
    }
    let v6 = match word(4) {
        4 if dst[4..] == [0; 12] && ipv4::unicast(dst[..4].try_into().unwrap()) => false,
        6 if dst[0] != 255
            && dst[..12] != [0; 12]
            && dst[..12] != [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255] =>
        {
            if dst[0] == 0xfe && dst[1] & 0xc0 == 0x80 && interface == 0 {
                return Err(-22);
            }
            true
        }
        _ => return Err(-22),
    };
    if interface != 0 && interface != ID {
        return Err(-19);
    }
    let deadline = start.checked_add(u64::from(ms) * 1_000_000).ok_or(-75)?;
    let session = t.space.login.as_ref().ok_or(-13)?;
    let pid = t.space.observation.pid;
    let owner = task::current();
    // A stopped job may wait arbitrarily long after completion. Give the
    // caller a private reference so it cannot monopolize a mailbox slot.
    let completion = Shared::new(Lock::new(None)).map_err(|_| -12)?;
    let index = {
        let mut q = MAIL.lock();
        if !authorized(t) {
            return Err(-13);
        }
        if t.cancellation_requested() {
            return Err(-4);
        }
        q.live?;
        let active = || q.slots.iter().flatten();
        if active().filter(|p| p.pid == pid).count() >= 4
            || active().filter(|p| p.session == session.id).count() >= 12
        {
            return Err(-11);
        }
        let index = q.slots.iter().position(Option::is_none).ok_or(-11)?;
        let mut token = [0; 12];
        token.copy_from_slice(&arch::hardware_entropy().map_err(|_| -11)?[..12]);
        token[2..4].copy_from_slice(&u16::from_ne_bytes([b[36], b[37]]).to_be_bytes());
        let stamp = now();
        let rates = [&t.space.echo_rate, &session.echo_rate, &RATE];
        let values = [
            rates[0].next(stamp, 8)?,
            rates[1].next(stamp, 24)?,
            rates[2].next(stamp, 32)?,
        ];
        for (r, v) in rates.into_iter().zip(values) {
            r.0.store(v, Ordering::Relaxed)
        }
        q.slots[index] = Some(Probe {
            owner,
            session: session.id,
            pid,
            deadline,
            v6,
            dst,
            token,
            route: None,
            sent: None,
            result: completion.clone(),
        });
        index
    };
    crate::virtio_net::wake();
    let outcome = loop {
        let flags = arch::disable();
        let mut q = MAIL.lock();
        let completed = *completion.lock();
        if let Some(result) = completed {
            drop(q);
            arch::restore(flags);
            break result;
        }
        if t.cancellation_requested() || !authorized(t) {
            q.slots[index] = None;
            let result = Err(-4);
            drop(q);
            arch::restore(flags);
            break result;
        }
        task::prepare_park(owner);
        drop(q);
        task::park_job_boundary(flags);
    };
    crate::virtio_net::wake();
    let (ttl, rtt) = outcome?;
    b[38] = ttl;
    b[40..].copy_from_slice(&rtt.to_ne_bytes());
    t.space
        .resident()
        .map_err(|_| -125)?
        .write(address, &b)
        .map_err(|_| -14)?;
    Ok(0)
}
#[derive(Clone, Copy, Default)]
struct Counters {
    rx_packets: u64,
    rx_bytes: u64,
    tx_packets: u64,
    tx_bytes: u64,
    rx_drops: u64,
    tx_drops: u64,
}
#[derive(Clone, Copy)]
struct Sample {
    mac: Mac,
    carrier: Option<bool>,
    fault: bool,
    c: Counters,
    v4: ipv4::Snapshot,
    v6: ipv6::Snapshot,
}
static SAMPLE: Lock<Option<Sample>> = Lock::new(None);
pub(crate) fn report(out: &mut impl Write) -> fmt::Result {
    let sample = *SAMPLE.lock();
    writeln!(out, "{{\"version\":2,\"interfaces\":[")?;
    if let Some(s) = sample {
        let [a, b, c, d, e, f] = s.mac;
        let carrier = match s.carrier {
            None => "null",
            Some(true) => "true",
            Some(false) => "false",
        };
        write!(
            out,
            "{{\"id\":{ID},\"driver\":\"virtio-net\",\"mac\":\"{a:02x}:{b:02x}:{c:02x}:{d:02x}:{e:02x}:{f:02x}\",\"carrier\":{carrier},\"sampled_at_ns\":{},\"ipv4\":",
            now()
        )?;
        s.v4.write(out)?;
        out.write_str(",\"ipv6\":")?;
        s.v6.write(out)?;
        let Counters {
            rx_packets,
            rx_bytes,
            tx_packets,
            tx_bytes,
            rx_drops,
            tx_drops,
        } = s.c;
        writeln!(
            out,
            ",\"rx_packets\":{rx_packets},\"rx_bytes\":{rx_bytes},\"tx_packets\":{tx_packets},\"tx_bytes\":{tx_bytes},\"rx_drops\":{rx_drops},\"tx_drops\":{tx_drops},\"last_error\":{}}}",
            if s.fault {
                "\"device failure\""
            } else {
                "null"
            }
        )?;
    }
    out.write_str("]}\n")
}
pub(crate) struct Stack {
    mac: Mac,
    v4: ipv4::Ipv4,
    v6: ipv6::Ipv6,
    c: Counters,
    carrier: Option<bool>,
    failed: bool,
    first6: bool,
}
impl Stack {
    pub fn new(mac: Mac) -> Self {
        Self {
            mac,
            v4: ipv4::Ipv4::new(mac),
            v6: ipv6::Ipv6::new(mac, ID),
            c: Counters::default(),
            carrier: None,
            failed: false,
            first6: false,
        }
    }
    fn publish(&self) {
        let s = Sample {
            mac: self.mac,
            c: self.c,
            carrier: self.carrier,
            fault: self.failed,
            v4: self.v4.snapshot(),
            v6: self.v6.snapshot(),
        };
        *SAMPLE.lock() = Some(s);
    }
    pub fn carrier(&mut self, value: Option<bool>) {
        if value == Some(false) && self.carrier != value {
            self.v4 = ipv4::Ipv4::new(self.mac);
            self.v6 = ipv6::Ipv6::new(self.mac, ID);
        }
        self.carrier = value;
        if value == Some(false) {
            self.service(None, &mut |_| false);
        }
    }
    pub fn fault(&mut self) {
        self.failed = true;
        self.carrier(Some(false));
        self.publish()
    }
    pub fn completed_tx(&mut self, bytes: usize) {
        self.c.tx_packets += 1;
        self.c.tx_bytes += bytes as u64
    }
    pub fn receive(&mut self, frame: &[u8], send: &mut Tx<'_>) {
        self.c.rx_packets += 1;
        self.c.rx_bytes += frame.len() as u64;
        let mut tx = |f: &[u8]| {
            let ok = send(f);
            if !ok {
                self.c.tx_drops += 1
            }
            ok
        };
        let result = if self.carrier == Some(false)
            || !(14..=1514).contains(&frame.len())
            || frame[6] & 1 != 0
            || frame[6..12] == [0; 6]
            || frame[6..12] == self.mac
        {
            Err(())
        } else {
            match &frame[12..14] {
                [8, 0] | [8, 6] => self.v4.receive(now(), frame, &mut tx),
                [0x86, 0xdd] => self.v6.receive(now(), frame, &mut tx),
                _ => Err(()),
            }
        };
        match result {
            Ok(Some(reply)) => {
                self.service(Some((frame[12] == 0x86, reply)), send);
            }
            Err(()) => self.c.rx_drops += 1,
            _ => {}
        }
    }
    pub fn tick(&mut self, send: &mut Tx<'_>) -> u64 {
        let mut next = u64::MAX;
        if self.carrier != Some(false) {
            for six in [self.first6, !self.first6] {
                next = next.min(if six {
                    self.v6.tick(now(), entropy(), send)
                } else {
                    self.v4.tick(now(), entropy(), send)
                });
            }
            self.first6 = !self.first6;
            next = next.min(self.service(None, send));
        }
        self.publish();
        next
    }
    fn service(&mut self, reply: Option<(bool, Reply)>, send: &mut Tx<'_>) -> u64 {
        let mut next = u64::MAX;
        let mut wakes = WakeBatch::new();
        let flags = arch::disable();
        let mut q = MAIL.lock();
        q.live = if self.carrier == Some(false) {
            Err(-100)
        } else {
            Ok(())
        };
        let live = q.live;
        for slot in &mut q.slots {
            let Some(p) = slot.as_mut() else { continue };
            let result = (|| {
                live?;
                // SAFETY: the caller cannot remove this slot and return while MAIL is held.
                let t = unsafe { &*p.owner };
                if t.cancellation_requested() || !authorized(t) {
                    return Err(-4);
                }
                let stamp = now();
                if stamp >= p.deadline {
                    return Err(-110);
                }
                let (src, hop) = if p.v6 {
                    self.v6.route(stamp, p.dst)
                } else {
                    self.v4.route(stamp, p.dst)
                }
                .ok_or(-101)?;
                if *p.route.get_or_insert((src, hop)) != (src, hop) {
                    return Err(-101);
                }
                if let Some(sent) = p.sent {
                    if let Some((six, r)) = &reply
                        && *six == p.v6
                        && r.src == p.dst
                        && r.dst == src
                        && r.token == p.token
                    {
                        return Ok(Some((r.ttl, stamp.saturating_sub(sent))));
                    }
                } else if reply.is_none() {
                    let mac = if p.v6 {
                        self.v6.resolve(stamp, hop, send)
                    } else {
                        self.v4.resolve(stamp, hop, send)
                    };
                    match mac {
                        Ok(mac) => {
                            let submitted = now();
                            if submitted >= p.deadline {
                                return Err(-110);
                            }
                            let valid = if p.v6 {
                                self.v6.route(submitted, p.dst)
                            } else {
                                self.v4.route(submitted, p.dst)
                            };
                            if valid != p.route {
                                return Err(-101);
                            }
                            if if p.v6 {
                                self.v6.echo(src, p.dst, mac, p.token, send)
                            } else {
                                self.v4.echo(src, p.dst, mac, p.token, send)
                            } {
                                p.sent = Some(submitted)
                            }
                        }
                        Err(-11) => {
                            next = next.min(stamp.saturating_add(SECOND));
                        }
                        Err(e) => return Err(e),
                    }
                }
                Ok(None)
            })();
            match result {
                Ok(None) => next = next.min(p.deadline),
                done => {
                    *p.result.lock() = Some(done.map(Option::unwrap));
                    wakes.wake(p.owner);
                    *slot = None;
                }
            }
        }
        drop(q);
        wakes.publish();
        arch::restore(flags);
        next
    }
}

#[cfg(test)]
mod tests;
