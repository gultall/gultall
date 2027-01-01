//! Ethernet, IPv6 and upper-layer framing. Ignore Ethernet padding.
use super::{Ip, Mac, SendFrame};

pub(super) const ALL: Ip = [0xff, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1];
pub(super) const ROUTERS: Ip = [0xff, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2];
pub(super) const SERVERS: Ip = [0xff, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 2];

pub(super) fn solicited(ip: Ip) -> Ip {
    let mut group = [0xff, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0xff, 0, 0, 0];
    group[13..].copy_from_slice(&ip[13..]);
    group
}
pub(super) fn multicast(ip: Ip) -> Mac {
    [0x33, 0x33, ip[12], ip[13], ip[14], ip[15]]
}
pub(super) fn local(ip: Ip) -> bool {
    ip[0] == 0xfe && ip[1] & 0xc0 == 0x80
}
pub(super) fn unicast(ip: Ip) -> bool {
    ip[0] != 0xff && ip[..12] != [0; 12] && !(ip[..10] == [0; 10] && ip[10..12] == [255; 2])
}
pub(super) fn mac_ok(mac: Mac) -> bool {
    mac[0] & 1 == 0 && mac != [0; 6]
}

pub(super) fn u16_at(data: &[u8], i: usize) -> u16 {
    u16::from_be_bytes([data[i], data[i + 1]])
}
pub(super) fn u32_at(data: &[u8], i: usize) -> u32 {
    u32::from_be_bytes(data[i..i + 4].try_into().unwrap())
}
pub(super) fn addr(data: &[u8], i: usize) -> Ip {
    data[i..i + 16].try_into().unwrap()
}

fn sum(src: Ip, dst: Ip, proto: u8, data: &[u8]) -> u16 {
    let mut sum = u32::from(proto) + data.len() as u32;
    for bytes in [&src[..], &dst[..], data] {
        let (words, tail) = bytes.as_chunks::<2>();
        for w in words {
            sum += u32::from(u16_at(w, 0));
        }
        if let Some(b) = tail.first() {
            sum += u32::from(*b) << 8;
        }
    }
    while sum > 0xffff {
        sum = (sum >> 16) + (sum & 65535);
    }
    !(sum as u16)
}

pub(super) struct Packet<'a> {
    pub src: Ip,
    pub dst: Ip,
    pub hop: u8,
    pub udp: bool,
    pub alert: bool,
    pub data: &'a [u8],
}

pub(super) fn decode(ip: &[u8]) -> Option<Packet<'_>> {
    if ip.len() < 40 || ip[0] >> 4 != 6 {
        return None;
    }
    let src = addr(ip, 8);
    let dst = addr(ip, 24);
    let mut payload = ip.get(40..40 + usize::from(u16_at(ip, 4)))?;
    let mut proto = ip[6];
    let mut alert = false;
    if proto == 0 {
        // The only supported extension is a Hop-by-Hop header containing
        // padding and one Router Alert (MLD value zero).
        let size = (usize::from(*payload.get(1)?) + 1) * 8;
        let mut options = payload.get(2..size)?;
        while let Some(&kind) = options.first() {
            if kind == 0 {
                options = &options[1..];
                continue;
            }
            let n = 2 + usize::from(*options.get(1)?);
            let option = options.get(..n)?;
            match kind {
                1 if option[2..].iter().all(|v| *v == 0) => {}
                5 if !alert && option == [5, 2, 0, 0] => alert = true,
                _ => return None,
            }
            options = &options[n..];
        }
        proto = payload[0];
        payload = &payload[size..];
        if !alert || proto != 58 || ip[7] != 1 {
            return None;
        }
    }
    if payload.len() < 8 || sum(src, dst, proto, payload) != 0 {
        return None;
    }
    match proto {
        17 if payload[..4] == [2, 35, 2, 34]
            && usize::from(u16_at(payload, 4)) == payload.len()
            && u16_at(payload, 6) != 0 =>
        {
            payload = &payload[8..]
        }
        58 if payload[1] == 0 && (!alert || payload[0] == 130) => {}
        _ => return None,
    }
    Some(Packet {
        src,
        dst,
        hop: ip[7],
        udp: proto == 17,
        alert,
        data: payload,
    })
}

pub(super) struct Frame {
    pub src: Ip,
    pub dst: Ip,
    pub from: Mac,
    pub to: Mac,
}
impl Frame {
    pub fn send(&self, hop: u8, proto: u8, data: &[u8], send: SendFrame<'_>) -> bool {
        let mut f = [0; 1514];
        f[..6].copy_from_slice(&self.to);
        f[6..12].copy_from_slice(&self.from);
        f[12..15].copy_from_slice(&[0x86, 0xdd, 0x60]);
        let mld = proto == 58 && hop == 1;
        let start = if mld { 62 } else { 54 };
        let n = data.len() + if proto == 17 { 8 } else { 0 };
        if n + start > f.len() {
            return false;
        }
        f[18..20].copy_from_slice(&((n + start - 54) as u16).to_be_bytes());
        f[20] = if mld { 0 } else { proto };
        f[21] = hop;
        f[22..38].copy_from_slice(&self.src);
        f[38..54].copy_from_slice(&self.dst);
        if mld {
            f[54..62].copy_from_slice(&[58, 0, 5, 2, 0, 0, 1, 0]);
        }
        let p = &mut f[start..start + n];
        let pos = if proto == 17 {
            p[..4].copy_from_slice(&[2, 34, 2, 35]);
            p[4..6].copy_from_slice(&(n as u16).to_be_bytes());
            p[8..].copy_from_slice(data);
            6
        } else {
            p.copy_from_slice(data);
            p[2..4].fill(0);
            2
        };
        let check = sum(self.src, self.dst, proto, p);
        let check = if proto == 17 && check == 0 {
            65535
        } else {
            check
        };
        p[pos..pos + 2].copy_from_slice(&check.to_be_bytes());
        send(&f[..start + n])
    }
}
