//! One IA_NA and one address per NIC. Independent from the router and
//! prefix lifetimes. Client DUID-LL remains stable through renew/rebind.
use super::*;

#[derive(Clone, Copy, PartialEq)]
enum Phase {
    Idle,
    Solicit,
    Request,
    Bound,
    Renew,
    Rebind,
    Info,
    Refresh,
    Decline,
}
use Phase::*;

pub(super) struct Dhcp {
    phase: Phase,
    fallback: bool,
    client: [u8; 10],
    iaid: [u8; 4],
    server: [u8; 130],
    size: usize,
    xid: Option<[u8; 3]>,
    next: u64,
    first: u64,
    t1: u64,
    t2: u64,
    tries: u8,
    ip: Ip,
}

fn walk<'a>(
    mut opts: &'a [u8],
    mut visit: impl FnMut(u16, &'a [u8]) -> Result<(), ()>,
) -> Result<(), ()> {
    while !opts.is_empty() {
        if opts.len() < 4 {
            return Err(());
        }
        let end = 4 + usize::from(u16_at(opts, 2));
        visit(u16_at(opts, 0), opts.get(4..end).ok_or(())?)?;
        opts = &opts[end..];
    }
    Ok(())
}
fn status(option: &[u8]) -> Result<(), ()> {
    if option.len() < 2 || u16_at(option, 0) != 0 {
        Err(())
    } else {
        Ok(())
    }
}
struct Lease {
    ip: Ip,
    valid: u64,
    preferred: u64,
    t1: u64,
    t2: u64,
}

fn lease(ia: &[u8], iaid: [u8; 4], received: u64) -> Result<Lease, ()> {
    if ia.len() < 12 || ia[..4] != iaid {
        return Err(());
    }
    let t1 = u32_at(ia, 4);
    let t2 = u32_at(ia, 8);
    if t2 != 0 && t1 > t2 {
        return Err(());
    }
    let mut result = None;
    walk(&ia[12..], |kind, v| {
        match kind {
            5 => {
                if v.len() < 24 {
                    return Err(());
                }
                let ip = addr(v, 0);
                let preferred = u32_at(v, 16);
                let valid = u32_at(v, 20);
                walk(
                    &v[24..],
                    |k, val| if k == 13 { status(val) } else { Ok(()) },
                )?;
                if !unicast(ip) || local(ip) || preferred > valid {
                    return Err(());
                }
                if result.is_none() {
                    let base = u64::from(if preferred > 0 { preferred } else { valid }) * SEC;
                    let timer = |seconds, offset| {
                        if seconds == 0 {
                            if base == u64::from(u32::MAX) * SEC {
                                NEVER
                            } else {
                                received.saturating_add(offset)
                            }
                        } else {
                            until(received, seconds)
                        }
                    };
                    let t1 = timer(t1, base / 2);
                    let t2 = timer(t2, base / 5 * 4);
                    result = Some(Lease {
                        ip,
                        valid: until(received, valid),
                        preferred: until(received, preferred),
                        t1: t1.min(t2),
                        t2,
                    });
                }
            }
            13 => status(v)?,
            _ => {}
        }
        Ok(())
    })?;
    result.ok_or(())
}

impl Dhcp {
    pub(super) fn new(mac: Mac, id: u64) -> Self {
        let mut client = [0, 3, 0, 1, 0, 0, 0, 0, 0, 0];
        client[4..].copy_from_slice(&mac);
        Self {
            client,
            iaid: (id as u32).to_be_bytes(),
            server: [0; 130],
            size: 0,
            phase: Idle,
            fallback: false,
            xid: None,
            next: NEVER,
            first: 0,
            t1: NEVER,
            t2: NEVER,
            tries: 0,
            ip: ZERO,
        }
    }
    pub(super) fn name(&self) -> &'static str {
        match self.phase {
            Idle => "idle",
            Solicit => "soliciting",
            Request => "requesting",
            Bound => "bound",
            Renew => "renewing",
            Rebind => "rebinding",
            Info => "information-request",
            Refresh => "configured",
            Decline => "declining",
        }
    }
    fn enter(&mut self, phase: Phase, next: u64) {
        self.phase = phase;
        self.next = next;
        self.tries = 0;
        self.xid = None;
    }
    pub(super) fn router_timeout(&mut self, now: u64) {
        if self.phase == Idle {
            self.fallback = true;
            self.enter(Solicit, now);
        }
    }

    pub(super) fn start(&mut self, managed: bool, now: u64) {
        // A router can arrive after fallback discovery has begun. Follow
        // its O flag without abandoning an existing lease or an explicit
        // managed exchange requested by another router.
        if managed {
            self.fallback = false;
            if matches!(self.phase, Idle | Info | Refresh) {
                self.enter(Solicit, now);
            }
        } else if self.phase == Idle || self.fallback && matches!(self.phase, Solicit | Request) {
            self.fallback = false;
            self.enter(Info, now);
        }
    }
    pub(super) fn restart(&mut self, now: u64) {
        self.enter(Solicit, now.saturating_add(SEC));
    }
    pub(super) fn decline(&mut self, now: u64, ip: Ip) {
        self.ip = ip;
        self.enter(Decline, now);
    }
    pub(super) fn tick(
        &mut self,
        now: u64,
        entropy: Option<u64>,
        state: &mut Snapshot,
        send: SendFrame<'_>,
    ) -> u64 {
        if self.phase == Renew && now >= self.t2 {
            self.enter(Rebind, now);
        }
        if self.next > now {
            return self.next;
        }
        match self.phase {
            Bound => self.enter(if now >= self.t2 { Rebind } else { Renew }, now),
            Refresh => self.enter(Info, now),
            Request if self.tries >= 10 => {
                self.restart(now);
                return self.next;
            }
            _ => {}
        }
        let kind = match self.phase {
            Solicit => 1,
            Request => 3,
            Renew => 5,
            Rebind => 6,
            Decline => 9,
            Info => 11,
            _ => return NEVER,
        };
        if self.xid.is_none() {
            let Some(value) = entropy else {
                state.error = Some("entropy unavailable");
                self.next = now.saturating_add(SEC);
                return self.next;
            };
            self.xid = Some(value.to_be_bytes()[5..].try_into().unwrap());
            self.first = now;
        }
        let mut msg = [0; 256];
        msg[0] = kind;
        msg[1..4].copy_from_slice(&self.xid.unwrap());
        let mut pos = 4;
        let mut put = |code: u16, data: &[u8]| {
            msg[pos..pos + 2].copy_from_slice(&code.to_be_bytes());
            msg[pos + 2..pos + 4].copy_from_slice(&(data.len() as u16).to_be_bytes());
            msg[pos + 4..pos + 4 + data.len()].copy_from_slice(data);
            pos += 4 + data.len();
        };
        put(1, &self.client);
        if matches!(self.phase, Request | Renew | Decline) {
            put(2, &self.server[..self.size]);
        }
        put(
            8,
            &((now.saturating_sub(self.first) / 10_000_000).min(65535) as u16).to_be_bytes(),
        );
        if self.phase != Decline {
            put(
                6,
                if self.phase == Info {
                    &[0, 23, 0, 32]
                } else {
                    &[0, 23]
                },
            );
        }
        if self.phase != Info {
            let mut ia = [0; 40];
            ia[..4].copy_from_slice(&self.iaid);
            ia[12..16].copy_from_slice(&[0, 5, 0, 24]);
            ia[16..32].copy_from_slice(&self.ip);
            put(
                3,
                if self.phase == Solicit {
                    &ia[..12]
                } else {
                    &ia
                },
            );
        }
        let f = Frame {
            src: state.addresses[LINK].ip,
            dst: SERVERS,
            from: self.client[4..].try_into().unwrap(),
            to: multicast(SERVERS),
        };
        if !f.send(64, 17, &msg[..pos], send) {
            self.next = now.saturating_add(RETRY);
        } else if self.phase == Decline {
            self.restart(now);
        } else {
            self.next = now.saturating_add(SEC << self.tries.min(6));
            self.tries = self.tries.saturating_add(1);
        }
        if self.phase == Renew {
            self.next = self.next.min(self.t2);
        }
        self.next
    }

    pub(super) fn receive(&mut self, now: u64, msg: &[u8], state: &mut Snapshot) -> Result<(), ()> {
        let advertise = self.phase == Solicit;
        if msg.len() < 4
            || self.tries == 0
            || msg[0] != if advertise { 2 } else { 7 }
            || msg[1..4] != self.xid.ok_or(())?
        {
            return Err(());
        }
        let mut client = false;
        let mut server = None;
        let mut offer = None;
        let mut dns = None;
        let mut refresh = None;
        walk(&msg[4..], |kind, v| {
            match kind {
                1 if !client && v == self.client => client = true,
                2 if server.is_none() && (3..=self.server.len()).contains(&v.len()) => {
                    server = Some(v)
                }
                3 if offer.is_none() && self.phase != Info => {
                    // T1, T2 and address lifetimes run from receipt. The
                    // exchange start only feeds the Elapsed Time option.
                    offer = Some(lease(v, self.iaid, now)?)
                }
                13 => status(v)?,
                23 if dns.is_none() && !v.is_empty() && v.len() % 16 == 0 => dns = Some(v),
                32 if refresh.is_none() && v.len() == 4 => refresh = Some(u32_at(v, 0).max(600)),
                1 | 2 | 3 | 23 | 32 => return Err(()),
                _ => {}
            }
            Ok(())
        })?;
        let server = server.ok_or(())?;
        if !client || matches!(self.phase, Request | Renew) && self.server[..self.size] != *server {
            return Err(());
        }
        if self.phase == Info {
            self.enter(Refresh, until(now, refresh.unwrap_or(86400)));
        } else {
            let lease = offer.ok_or(())?;
            if lease.valid <= now {
                if matches!(self.phase, Renew | Rebind) && lease.ip == self.ip {
                    state.addresses[MANAGED] = Address::default();
                    state.dns[2..].fill(Entry::default());
                    self.restart(now);
                    return Ok(());
                }
                return Err(());
            }
            if state.addresses[SLAAC..]
                .iter()
                .any(|a| a.valid > now && a.ip == lease.ip)
            {
                return Err(());
            }
            self.ip = lease.ip;
            self.size = server.len();
            self.server[..self.size].copy_from_slice(server);
            if advertise {
                self.enter(Request, now);
                return Ok(());
            }
            let a = &mut state.addresses[MANAGED];
            if a.ip == self.ip && a.valid > now {
                a.valid = lease.valid;
                a.preferred = lease.preferred;
            } else {
                *a = Address::tentative(self.ip, now, lease.preferred, lease.valid);
            }
            self.t1 = lease.t1;
            self.t2 = lease.t2;
            self.enter(Bound, self.t1);
        }
        let slots = &mut state.dns[2..];
        slots.fill(Entry::default());
        let expiry = if self.phase == Bound {
            state.addresses[MANAGED].valid
        } else {
            self.next
        };
        for chunk in dns.unwrap_or_default().as_chunks::<16>().0 {
            let ip = addr(chunk, 0);
            if unicast(ip) {
                update(
                    slots,
                    now,
                    Entry {
                        ip,
                        length: 128,
                        until: expiry,
                    },
                );
            }
        }
        Ok(())
    }
}
