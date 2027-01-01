//! RFC 4861 host-side router and neighbor discovery.
use super::*;

pub(super) fn solicit(mac: Mac, src: Ip, target: Ip, send: SendFrame<'_>) -> bool {
    let mut data = [0; 32];
    data[0] = 135;
    data[8..24].copy_from_slice(&target);
    data[24..26].copy_from_slice(&[1, 1]);
    data[26..].copy_from_slice(&mac);
    let dst = solicited(target);
    let n = if src == ZERO { 24 } else { 32 };
    Frame {
        src,
        dst,
        from: mac,
        to: multicast(dst),
    }
    .send(255, 58, &data[..n], send)
}

// Walk twice for router advertisements. No mutation before every option
// (including trailing bytes) has been validated.
fn options(mut bytes: &[u8], mut visit: impl FnMut(&[u8]) -> Result<(), ()>) -> Result<(), ()> {
    while !bytes.is_empty() {
        let n = usize::from(*bytes.get(1).ok_or(())?) * 8;
        if n == 0 {
            return Err(());
        }
        visit(bytes.get(..n).ok_or(())?)?;
        bytes = &bytes[n..];
    }
    Ok(())
}
fn validate(bytes: &[u8], kind: u8, from: Mac) -> Result<bool, ()> {
    let mut found = false;
    options(bytes, |o| {
        match o[0] {
            1 | 2 => {
                if found || kind != o[0] || o[2..] != from {
                    return Err(());
                }
                found = true;
            }
            3 if o.len() != 32 || o[2] > 128 => return Err(()),
            5 if o.len() != 8 => return Err(()),
            25 if o.len() < 24 || o.len() % 16 != 8 => return Err(()),
            _ => {}
        }
        Ok(())
    })?;
    Ok(found)
}

impl Ipv6 {
    pub(crate) fn resolve(&mut self, now: u64, next: Ip, send: SendFrame<'_>) -> Result<Mac, i64> {
        let link = self.state.addresses[LINK];
        if !link.usable(now) {
            return Err(-101);
        }
        let i = self
            .neighbors
            .iter()
            .position(|n| n.ip == next)
            .or_else(|| {
                // An unresolved entry has no owner once the last waiting
                // call exits. Reuse idle slots even after cancellation.
                self.neighbors
                    .iter()
                    .position(|n| n.ip == ZERO || n.next <= now)
            })
            .or_else(|| {
                self.neighbors
                    .iter()
                    .enumerate()
                    .filter(|(_, n)| n.mac != [0; 6])
                    .min_by_key(|(_, n)| n.next)
                    .map(|(i, _)| i)
            })
            .ok_or(-105i64)?;
        let n = &mut self.neighbors[i];
        if n.ip == next && n.next > now {
            return if n.mac == [0; 6] { Err(-11) } else { Ok(n.mac) };
        }
        if n.ip != next || n.mac != [0; 6] {
            *n = Neighbor {
                ip: next,
                ..Default::default()
            };
        }
        if n.tries >= 3 {
            *n = Neighbor::default();
            return Err(-110);
        }
        if solicit(self.mac, link.ip, next, send) {
            n.tries += 1;
            n.next = now.saturating_add(SEC);
        } else {
            n.next = now.saturating_add(RETRY);
        }
        Err(-11)
    }

    fn learn(&mut self, now: u64, ip: Ip, mac: Mac) {
        let index = self.neighbors.iter().position(|n| n.ip == ip).or_else(|| {
            self.neighbors
                .iter()
                .position(|n| n.ip == ZERO || n.next <= now)
        });
        if let Some(i) = index {
            self.neighbors[i] = Neighbor {
                ip,
                mac,
                next: now.saturating_add(30 * SEC),
                tries: 0,
            };
        }
    }

    pub(super) fn neighbor(
        &mut self,
        now: u64,
        p: &Packet<'_>,
        from: Mac,
        send: SendFrame<'_>,
    ) -> Result<(), ()> {
        if p.data.len() < 24 {
            return Err(());
        }
        let target = addr(p.data, 8);
        if !unicast(target) {
            return Err(());
        }
        let ns = p.data[0] == 135;
        let ll = validate(&p.data[24..], if ns { 1 } else { 2 }, from)?;
        let dad = p.src == ZERO;
        if ns {
            if p.dst != target && p.dst != solicited(target)
                || dad && (ll || p.dst != solicited(target))
            {
                return Err(());
            }
        } else if dad || (p.dst[0] == 255 && (p.dst != ALL || p.data[4] & 0x40 != 0)) {
            return Err(());
        }
        if let Some(i) = self
            .state
            .addresses
            .iter()
            .position(|a| a.valid > now && a.ip == target)
        {
            let a = self.state.addresses[i];
            if !a.usable(now) {
                if !ns || dad {
                    self.state.addresses[i] = Address::default();
                    self.state.error = Some("duplicate address");
                    match i {
                        LINK => self.local_retry = now.saturating_add(SEC),
                        MANAGED => {
                            self.state.dns[2..].fill(Entry::default());
                            self.dhcp.decline(now, target);
                        }
                        _ => {}
                    }
                }
                return Ok(());
            }
            if !ns {
                return Err(());
            }
            if ll {
                self.learn(now, p.src, from);
            }
            let mut data = [0; 32];
            data[0] = 136;
            data[4] = if dad { 0x20 } else { 0x60 };
            data[8..24].copy_from_slice(&target);
            data[24..26].copy_from_slice(&[2, 1]);
            data[26..].copy_from_slice(&self.mac);
            let (dst, to) = if dad {
                (ALL, multicast(ALL))
            } else {
                (p.src, from)
            };
            if !(Frame {
                src: target,
                dst,
                from: self.mac,
                to,
            })
            .send(255, 58, &data, send)
            {
                return Err(());
            }
        } else if !ns
            && ll
            && p.src == target
            && p.data[4] & 0x40 != 0
            && self
                .neighbors
                .iter()
                .any(|n| n.ip == target && n.mac == [0; 6] && n.tries > 0 && now < n.next)
        {
            self.learn(now, target, from);
        } else {
            return Err(());
        }
        Ok(())
    }

    pub(super) fn advertisement(&mut self, now: u64, p: &Packet<'_>, from: Mac) -> Result<(), ()> {
        if !local(p.src) || p.data.len() < 16 || (p.dst[0] == 255 && p.dst != ALL) {
            return Err(());
        }
        let opts = &p.data[16..];
        if validate(opts, 1, from)? {
            self.learn(now, p.src, from);
        }
        self.rs = NEVER;
        update(
            &mut self.state.routers,
            now,
            Entry {
                ip: p.src,
                length: 128,
                until: until(now, u16_at(p.data, 6).into()),
            },
        );
        if p.data[5] & 0xc0 != 0 {
            self.dhcp.start(p.data[5] & 0x80 != 0, now);
        }
        options(opts, |o| {
            match o[0] {
                3 => self.prefix(now, o),
                5 => {
                    let mtu = u32_at(o, 4);
                    if (1280..=1500).contains(&mtu) {
                        self.mtu = mtu;
                    }
                }
                25 => {
                    let expiry = until(now, u32_at(o, 4));
                    for server in o[8..].as_chunks::<16>().0 {
                        let ip = addr(server, 0);
                        if unicast(ip) {
                            update(
                                &mut self.state.dns[..2],
                                now,
                                Entry {
                                    ip,
                                    length: 128,
                                    until: expiry,
                                },
                            );
                        }
                    }
                }
                _ => {}
            }
            Ok(())
        })
    }

    fn prefix(&mut self, now: u64, o: &[u8]) {
        let length = o[2];
        let mask = u128::MAX.checked_shl(128 - u32::from(length)).unwrap_or(0);
        let prefix = (u128::from_be_bytes(addr(o, 16)) & mask).to_be_bytes();
        if local(prefix) || prefix[0] == 255 {
            return;
        }
        let mut valid = until(now, u32_at(o, 4));
        let preferred = until(now, u32_at(o, 8));
        if o[3] & 0x80 != 0 {
            update(
                &mut self.state.prefixes,
                now,
                Entry {
                    ip: prefix,
                    length,
                    until: valid,
                },
            );
        }
        let link = self.state.addresses[LINK];
        if !link.usable(now) || o[3] & 0x40 == 0 || length != 64 || preferred > valid {
            return;
        }
        let mut ip = prefix;
        ip[8..].copy_from_slice(&link.ip[8..]);
        if !unicast(ip) || self.state.addresses[MANAGED].ip == ip {
            return;
        }
        let list = &mut self.state.addresses[SLAAC..];
        if let Some(a) = list.iter_mut().find(|a| a.ip == ip && a.valid > now) {
            // RFC 4862 5.5.3(e) limits unauthenticated lifetime reductions.
            let floor = now.saturating_add(7200 * SEC);
            if valid <= floor && valid <= a.valid {
                valid = a.valid.min(floor);
            }
            a.preferred = preferred;
            a.valid = valid;
        } else if valid > now
            && let Some(a) = list.iter_mut().find(|a| a.valid <= now)
        {
            *a = Address::tentative(ip, now, preferred, valid);
        }
    }
}
