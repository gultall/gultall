use super::*;
const MAC: Mac = [2, 3, 4, 5, 6, 7];
const CLIENT: u32 = 0xc000022a;
const SERVER: u32 = 0xc0000201;

fn packet(kind: u8) -> [u8; 342] {
    let mut b = [0; 342];
    header(&mut b, [2; 6], MAC, SERVER, CLIENT, 17);
    b[34..40].copy_from_slice(&[0, 67, 0, 68, 1, 52]);
    let d = &mut b[42..];
    d[..3].copy_from_slice(&[2, 1, 6]);
    put(&mut d[4..], 1);
    put(&mut d[16..], CLIENT);
    d[28..34].copy_from_slice(&MAC);
    d[236..268].copy_from_slice(&[
        99, 130, 83, 99, 53, 1, kind, 54, 4, 192, 0, 2, 1, 51, 4, 0, 0, 0, 60, 1, 4, 255, 255, 255,
        0, 3, 4, 192, 0, 2, 1, 255,
    ]);
    let c = udp_check(&b);
    b[40..42].copy_from_slice(&c.to_be_bytes());
    b
}
fn staged() -> Ipv4 {
    let mut s = Ipv4::new(MAC);
    let mut send = |b: &[u8]| {
        assert_eq!(udp_check(b), 0);
        true
    };
    let first = s.tick(0, Some(1), &mut send);
    s.tick(first, None, &mut send);
    s.receive(2, &packet(2), &mut send).unwrap();
    s.tick(3, None, &mut send);
    s.receive(4, &packet(5), &mut send).unwrap();
    assert_eq!(s.candidate.end, 3 + 60 * SECOND);
    assert!(s.snapshot().lease.is_none());
    s
}
#[test]
fn actual_probe_spacing_and_lease_expiry() {
    for blocked in 0..3 {
        let mut s = staged();
        let mut due = s.due;
        for i in 0..3 {
            if blocked == i {
                due = s.tick(due, None, &mut |_| false);
                assert_eq!(s.tries, i);
            }
            let start = due;
            due = s.tick(due, None, &mut |b| {
                assert_eq!(long(&b[28..]), 0);
                true
            });
            assert!(due >= start + SECOND);
            s.tick(due - 1, None, &mut |_| panic!());
            assert!(s.snapshot().lease.is_none());
        }
        let t1 = s.tick(due, None, &mut |_| true);
        assert_eq!(s.route(due, ip(0xcb007101)), Some((ip(CLIENT), ip(SERVER))));
        assert_eq!(s.route(due, ip(0xc00002ff)), None);
        assert_eq!(t1, 3 + 30 * SECOND);
        s.tick(t1, Some(3), &mut |_| true);
        assert!(s.state.phase == Renewing);
        s.tick(s.candidate.t2, None, &mut |_| true);
        assert!(s.state.phase == Rebinding);
        s.tick(3 + 60 * SECOND, None, &mut |_| true);
        assert!(s.state.lease.is_none());
    }
}
#[test]
fn timeout_conflict_and_expired_candidate() {
    let mut s = staged();
    s.tick(10, None, &mut |_| false);
    s.tick(10 + 5 * SECOND, None, &mut |_| true);
    assert!(s.state.phase == Start);
    let mut s = staged();
    let mut b = [0; 42];
    Ipv4::new([2; 6]).arp(0, CLIENT, None, &mut |f| {
        b.copy_from_slice(f);
        true
    });
    s.receive(12, &b, &mut |_| true).unwrap();
    assert_eq!(
        s.tick(12, None, &mut |b| {
            assert_eq!(b[284], 4);
            true
        }),
        12 + 10 * SECOND
    );
    let mut s = staged();
    for _ in 0..3 {
        s.tick(s.due, None, &mut |_| true);
    }
    s.tick(s.candidate.end, None, &mut |_| panic!());
    assert!(s.state.lease.is_none());
}
#[test]
fn malformed_packets_and_echo() {
    let mut s = Ipv4::new(MAC);
    s.tick(0, Some(1), &mut |_| true);
    s.tick(1, None, &mut |_| true);
    let b = packet(2);
    for i in 0..b.len() {
        assert!(s.receive(2, &b[..i], &mut |_| true).is_err())
    }
    for i in [14, 24, 40, 46, 278] {
        let mut bad = b;
        bad[i] ^= 1;
        assert!(s.receive(2, &bad, &mut |_| true).is_err());
    }
    let mut bad = b;
    bad[40..42].fill(0);
    bad[46] ^= 1;
    assert!(s.receive(2, &bad, &mut |_| true).is_err());
    bad[46] ^= 1;
    bad[281] = 255;
    assert!(s.receive(2, &bad, &mut |_| true).is_err());
    let mut s = staged();
    s.bind();
    let mut frame = [0; 50];
    Ipv4::new([2; 6]).echo(ip(SERVER), ip(CLIENT), MAC, [1; 12], &mut |b| {
        frame.copy_from_slice(b);
        true
    });
    let mut response = [0; 50];
    let mut arp = [0; 42];
    s.receive(10, &frame, &mut |b| {
        arp.copy_from_slice(b);
        true
    })
    .unwrap();
    assert_eq!(long(&arp[38..]), SERVER);
    Ipv4::new([2; 6]).arp(SERVER, CLIENT, Some(MAC), &mut |b| {
        arp.copy_from_slice(b);
        true
    });
    s.receive(11, &arp, &mut |_| panic!()).unwrap();
    s.tick(12, None, &mut |b| {
        response.copy_from_slice(b);
        true
    });
    let mut peer = Ipv4::new([2; 6]);
    peer.state.lease = Some(Lease {
        addr: SERVER,
        ..s.candidate
    });
    let r = peer
        .receive(11, &response, &mut |_| false)
        .unwrap()
        .unwrap();
    assert_eq!(
        (r.src, r.dst, r.token, r.ttl),
        (ip(CLIENT), ip(SERVER), [1; 12], 64)
    );
    let mut json = String::new();
    s.snapshot().write(&mut json).unwrap();
    assert!(json.contains("192.0.2.42"));
}

pub(in crate::network) fn resolved() -> Ipv4 {
    let mut s = staged();
    s.bind();
    s.neighbors[0] = Neighbor {
        addr: SERVER,
        mac: [2; 6],
        due: NEVER,
        tries: 0,
    };
    s
}

#[test]
fn mutate_dhcp_options_and_lengths() {
    let mut seed = 43u32;
    let mut random = || {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (seed >> 24) as usize
    };
    for _ in 0..4096 {
        let mut s = Ipv4::new(MAC);
        s.tick(0, Some(1), &mut |_| true);
        s.tick(1, None, &mut |_| true);
        let mut b = packet(2);
        // Keep UDP admissible to reach the actual BOOTP option walker.
        b[40..42].fill(0);
        for _ in 0..4 {
            b[282 + random() % 60] = random() as u8;
        }
        let end = 282 + random() % 61;
        let _ = s.offer(2, CLIENT, &b[42..end]);
        assert!(s.snapshot().lease.is_none());
    }
}

#[test]
fn nak_and_infinite_lifetimes() {
    let mut s = staged();
    s.bind();
    let mut request = Vec::new();
    let first = s.candidate.t1;
    s.tick(first, Some(1), &mut |b| {
        request.extend_from_slice(b);
        true
    });
    assert_eq!(long(&request[38..]), SERVER);
    let mut arp = [0; 42];
    Ipv4::new([2; 6]).arp(SERVER, CLIENT, Some(MAC), &mut |b| {
        arp.copy_from_slice(b);
        true
    });
    s.receive(first + 1, &arp, &mut |_| panic!()).unwrap();
    s.tick(first + SECOND, None, &mut |b| {
        assert_eq!(long(&b[26..]), CLIENT);
        assert_eq!(long(&b[30..]), SERVER);
        assert_eq!(udp_check(b), 0);
        true
    });
    let mut ack = packet(5);
    let lease = 42 + 251;
    put(&mut ack[lease..], ALL);
    s.offer(first + SECOND + 1, CLIENT, &ack[42..]).unwrap();
    assert_eq!(s.live(first + 100 * SECOND).unwrap().end, NEVER);
    let mut json = String::new();
    s.snapshot().write(&mut json).unwrap();
    assert!(json.contains("\"infinite_lease\":true,\"lease_seconds\":null,\"expires_at_ns\":null"));
    let mut s = resolved();
    s.tick(first, Some(1), &mut |_| true);
    s.offer(first + 1, ALL, &packet(6)[42..]).unwrap();
    assert!(s.route(first + 1, ip(SERVER)).is_none());
}

#[test]
fn late_server_starts_lease_at_request() {
    let mut s = Ipv4::new(MAC);
    let mut due = s.tick(0, Some(1), &mut |_| true);
    s.tick(due, None, &mut |_| false);
    assert!(s.receive(due, &packet(2), &mut |_| true).is_err());
    due = s.due;
    let first = due;
    while due < first + 61 * SECOND {
        due = s.tick(due, None, &mut |_| true);
    }
    s.tick(due, None, &mut |_| true);
    s.receive(due, &packet(2), &mut |_| true).unwrap();
    // A blocked REQUEST cannot start the lease or admit an early ACK.
    let request = s.tick(due, None, &mut |_| false);
    assert!(s.receive(due, &packet(5), &mut |_| true).is_err());
    s.tick(request, None, &mut |_| true);
    s.receive(request + SECOND / 2, &packet(5), &mut |_| true)
        .unwrap();
    for _ in 0..4 {
        s.tick(s.due, None, &mut |_| true);
    }
    let bound = s.snapshot().lease.unwrap();
    assert_eq!(bound.t1, request + 30 * SECOND);
    assert_eq!(bound.end, request + 60 * SECOND);
}
