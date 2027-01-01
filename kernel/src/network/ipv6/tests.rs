use super::*;
const MAC: Mac = [2, 1, 2, 3, 4, 5];
const PEER: Mac = [2, 6, 7, 8, 9, 10];
fn ip(s: &str) -> Ip {
    s.parse::<Ipv6Addr>().unwrap().octets()
}

fn incoming(src: Ip, dst: Ip, hop: u8, proto: u8, data: &[u8]) -> Vec<u8> {
    let mut f = Vec::new();
    let to = if dst[0] == 255 { multicast(dst) } else { MAC };
    Frame {
        src,
        dst,
        from: PEER,
        to,
    }
    .send(hop, proto, data, &mut |frame| {
        f.extend_from_slice(frame);
        true
    });
    if proto == 17 {
        // Interchanging the ports does not change the one's complement sum.
        f[54..58].copy_from_slice(&[2, 35, 2, 34]);
    }
    f
}
fn ready() -> Ipv6 {
    let mut v = Ipv6::new(MAC, 1);
    assert_eq!(v.tick(0, Some(17), &mut |_| true), SEC);
    assert_eq!(v.tick(SEC, None, &mut |_| true), 5 * SEC);
    assert!(v.assigned(SEC, ip("fe80::11")));
    v
}
fn ra(flags: u8, prefix_flags: u8) -> Vec<u8> {
    let mut data = [0; 48];
    data[0] = 134;
    data[5] = flags;
    data[7] = 3;
    data[16..20].copy_from_slice(&[3, 4, 64, prefix_flags]);
    data[23] = 20;
    data[27] = 10;
    data[32..].copy_from_slice(&ip("2001:db8:1::"));
    incoming(ip("fe80::1"), ALL, 255, 58, &data)
}

#[test]
fn dad_spacing_conflict_and_tx_timeout() {
    let mut v = Ipv6::new(MAC, 1);
    v.tick(0, Some(17), &mut |_| false);
    v.tick(2 * SEC, None, &mut |_| false);
    assert!(!v.assigned(2 * SEC, ip("fe80::11")));
    let mut dad = 0;
    assert_eq!(
        v.tick(3 * SEC, None, &mut |f| {
            if f[20] == 58 && f[54] == 135 {
                assert_eq!(addr(f, 22), ZERO);
                assert_eq!(addr(f, 38), ip("ff02::1:ff00:11"));
                dad += 1;
            }
            true
        }),
        4 * SEC
    );
    assert_eq!(dad, 1);
    v.tick(4 * SEC - 1, None, &mut |_| true);
    assert!(!v.assigned(4 * SEC - 1, ip("fe80::11")));
    let mut ns = [0; 24];
    ns[0] = 135;
    ns[8..].copy_from_slice(&ip("fe80::11"));
    let f = incoming(ZERO, ip("ff02::1:ff00:11"), 255, 58, &ns);
    v.receive(4 * SEC - 1, &f, &mut |_| true).unwrap();
    v.tick(4 * SEC, None, &mut |_| true);
    assert!(!v.assigned(4 * SEC, ip("fe80::11")));
    v.tick(5 * SEC, Some(18), &mut |_| false);
    v.tick(10 * SEC, None, &mut |_| true);
    assert_eq!(v.state.error, Some("DAD timed out"));
    v.tick(11 * SEC, Some(19), &mut |_| true);
    v.tick(12 * SEC, None, &mut |_| true);
    assert!(v.assigned(12 * SEC, ip("fe80::13")));
}

#[test]
fn router_validation_and_independent_lifetimes() {
    let mut v = ready();
    let valid = ra(0, 0xc0);
    for len in 0..valid.len() {
        assert!(v.receive(SEC, &valid[..len], &mut |_| true).is_err());
    }
    let mut bad = valid.clone();
    bad[21] = 254;
    assert!(v.receive(SEC, &bad, &mut |_| true).is_err());
    bad = valid.clone();
    bad[64] ^= 1;
    assert!(v.receive(SEC, &bad, &mut |_| true).is_err());
    let mut data = valid[54..].to_vec();
    data.extend_from_slice(&[5, 0]);
    bad = incoming(ip("fe80::1"), ALL, 255, 58, &data);
    assert!(v.receive(SEC, &bad, &mut |_| true).is_err());
    assert_eq!(v.state.routers[0].until, 0);
    v.receive(SEC, &valid, &mut |_| true).unwrap();
    v.tick(SEC, None, &mut |_| true);
    let mut text = String::new();
    v.snapshot().write(&mut text).unwrap();
    assert!(!text.contains("slaac"));
    v.tick(2 * SEC, None, &mut |_| true);
    let guest = ip("2001:db8:1::11");
    let peer = ip("2001:db8:1::42");
    let far = ip("2001:db8:2::42");
    assert_eq!(v.route(2 * SEC, far), Some((guest, ip("fe80::1"))));
    assert_eq!(v.route(4 * SEC, far), None);
    assert_eq!(v.route(4 * SEC, peer), Some((guest, peer)));
    assert_eq!(v.route(21 * SEC, peer), None);
    text.clear();
    v.snapshot().write(&mut text).unwrap();
    assert!(text.contains("slaac"));
    assert!(text.contains("2001:db8:1::11"));
}

#[test]
fn neighbor_and_odd_length_echo() {
    let mut v = ready();
    let src = ip("fe80::42");
    let dst = ip("fe80::11");
    let mut tx = Vec::new();
    let mut capture = |f: &[u8]| {
        tx.push(f.to_vec());
        true
    };
    let mut ns = [0; 32];
    ns[0] = 135;
    ns[8..24].copy_from_slice(&dst);
    ns[24..26].copy_from_slice(&[1, 1]);
    ns[26..].copy_from_slice(&PEER);
    v.receive(
        SEC,
        &incoming(src, solicited(dst), 255, 58, &ns),
        &mut capture,
    )
    .unwrap();
    let echo = [128, 0, 0, 0, 12, 34, 56, 78, 91];
    v.receive(SEC, &incoming(src, dst, 32, 58, &echo), &mut capture)
        .unwrap();
    assert_eq!(tx[0][54], 136);
    let reply = decode(&tx[1][14..]).unwrap();
    assert_eq!((reply.src, reply.dst, reply.data[0]), (dst, src, 129));
    assert_eq!(&reply.data[4..], &echo[4..]);
    let token = [47; 12];
    v.echo(dst, src, PEER, token, &mut |f| {
        assert_eq!(&decode(&f[14..]).unwrap().data[4..], &token);
        true
    });
    let mut data = [129; 16];
    data[1] = 0;
    data[4..].copy_from_slice(&token);
    let reply = v
        .receive(SEC, &incoming(src, dst, 100, 58, &data), &mut |_| false)
        .unwrap()
        .unwrap();
    assert_eq!(
        (reply.src, reply.dst, reply.ttl, reply.token),
        (src, dst, 100, token)
    );
}

fn dhcp(kind: u8, xid: u8) -> Vec<u8> {
    let mut bytes = vec![kind, 0, 0, xid, 0, 1, 0, 10, 0, 3, 0, 1];
    bytes.extend_from_slice(&MAC);
    bytes.extend_from_slice(&[0, 2, 0, 4, 0, 3, 0, 7]);
    bytes.extend_from_slice(&[0, 3, 0, 40, 0, 0, 0, 1, 0, 0, 0, 4, 0, 0, 0, 7, 0, 5, 0, 24]);
    bytes.extend_from_slice(&ip("2001:db8:1::77"));
    bytes.extend_from_slice(&[0, 0, 0, 8, 0, 0, 0, 10]);
    incoming(ip("fe80::1"), ip("fe80::11"), 64, 17, &bytes)
}
fn managed(slaac: bool) -> Ipv6 {
    let mut v = ready();
    v.receive(SEC, &ra(0x80, if slaac { 0xc0 } else { 0x80 }), &mut |_| {
        true
    })
    .unwrap();
    let mut exchanges = Vec::new();
    let mut capture = |f: &[u8]| {
        if f[20] == 17 {
            assert_eq!(addr(f, 38), ip("ff02::1:2"));
            exchanges.push(f[62]);
        }
        true
    };
    v.tick(SEC, Some(1), &mut capture);
    assert!(v.receive(SEC, &dhcp(2, 2), &mut capture).is_err());
    let msg = dhcp(2, 1);
    for len in 0..msg.len() - 62 {
        let f = incoming(ip("fe80::1"), ip("fe80::11"), 64, 17, &msg[62..62 + len]);
        assert!(v.receive(SEC, &f, &mut capture).is_err());
    }
    v.receive(SEC, &msg, &mut capture).unwrap();
    v.tick(SEC, Some(2), &mut capture);
    assert!(v.receive(SEC, &dhcp(7, 1), &mut capture).is_err());
    v.receive(SEC, &dhcp(7, 2), &mut capture).unwrap();
    v.tick(SEC, None, &mut capture);
    assert_eq!(exchanges, [1, 3]);
    assert!(!v.assigned(SEC, ip("2001:db8:1::77")));
    v
}
#[test]
fn managed_renew_rebind_expire_and_decline() {
    let mut v = managed(false);
    v.tick(2 * SEC, None, &mut |_| true);
    let peer = ip("2001:db8:1::42");
    let guest = ip("2001:db8:1::77");
    assert_eq!(v.route(2 * SEC, peer), Some((guest, peer)));
    for (s, kind) in [(5, 5), (8, 6)] {
        let mut sent = Vec::new();
        v.tick(s * SEC, Some(3), &mut |f| {
            sent.push(f[62]);
            true
        });
        assert_eq!(sent, [kind]);
    }
    v.tick(11 * SEC, None, &mut |_| true);
    assert!(!v.assigned(11 * SEC, guest));
    assert!(v.assigned(11 * SEC, ip("fe80::11")));
    let mut v = managed(false);
    let mut na = [0; 24];
    na[0] = 136;
    na[8..].copy_from_slice(&guest);
    v.receive(SEC, &incoming(guest, ALL, 255, 58, &na), &mut |_| true)
        .unwrap();
    let mut sent = Vec::new();
    v.tick(SEC, Some(8), &mut |f| {
        sent.push(f[62]);
        true
    });
    assert_eq!(sent, [9]);
    assert!(!v.assigned(2 * SEC, guest));
}

#[test]
fn deprecated_reply_expiry_and_source_selection() {
    let mut v = managed(true);
    v.tick(2 * SEC, None, &mut |_| true);
    let src = ip("2001:db8:1::42");
    let dhcp = ip("2001:db8:1::77");
    let slaac = ip("2001:db8:1::11");
    assert_eq!(v.route(10 * SEC, src), Some((slaac, src)));
    let now = 11 * SEC - 100;
    let data = [128, 0, 0, 0, 1, 2, 3, 4];
    v.receive(now, &incoming(src, dhcp, 64, 58, &data), &mut |_| true)
        .unwrap();
    assert!(v.pending.is_some());
    let mut na = [0; 32];
    na[0] = 136;
    na[4] = 0x60;
    na[8..24].copy_from_slice(&src);
    na[24..26].copy_from_slice(&[2, 1]);
    na[26..].copy_from_slice(&PEER);
    v.receive(
        now,
        &incoming(src, ip("fe80::11"), 255, 58, &na),
        &mut |_| true,
    )
    .unwrap();
    for dst in [dhcp, slaac] {
        let mut replies = Vec::new();
        v.receive(now, &incoming(src, dst, 64, 58, &data), &mut |f| {
            replies.push(addr(f, 22));
            true
        })
        .unwrap();
        assert_eq!(replies, [dst]);
    }
    v.tick(11 * SEC, None, &mut |f| {
        assert_ne!(f[54], 129);
        true
    });
    assert!(v.pending.is_none());
}

#[test]
fn malformed_packets_do_not_panic() {
    let mut v = ready();
    let mut seed = 1u32;
    let mut rand = || {
        seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        (seed >> 24) as u8
    };
    for _ in 0..4096 {
        let mut data = vec![0; usize::from(rand()) + 8];
        data.fill_with(&mut rand);
        data[0] = [134, 135, 136, 128, 129][usize::from(rand()) % 5];
        data[1] = 0;
        let mut f = incoming(ip("fe80::1"), ALL, 255, 58, &data);
        let _ = v.receive(SEC, &f, &mut |_| true);
        f[20] = 0;
        let _ = v.receive(SEC, &f, &mut |_| true);
    }
}

#[test]
fn unsolicited_router_options_and_stateless_refresh() {
    let mut v = ready();
    let mut data = ra(0x40, 0x40)[54..].to_vec();
    data.extend_from_slice(&[5, 1, 0, 0, 0, 0, 5, 0]); // MTU 1280
    data.extend_from_slice(&[25, 3, 0, 0, 0, 0, 0, 3]);
    let rd = ip("2001:db8::53");
    data.extend_from_slice(&rd);
    v.receive(
        SEC,
        &incoming(ip("fe80::1"), ALL, 255, 58, &data),
        &mut |_| true,
    )
    .unwrap();
    assert_eq!(v.mtu, 1280);
    assert_eq!(v.state.dns[0].ip, rd);
    assert_eq!(v.state.dns[0].until, 4 * SEC);
    let mut packets = Vec::new();
    let mut capture = |f: &[u8]| {
        if f[20] == 17 {
            packets.push(f[62]);
        }
        true
    };
    v.tick(SEC, Some(88), &mut capture);
    let mut reply = vec![7, 0, 0, 88, 0, 1, 0, 10, 0, 3, 0, 1];
    reply.extend_from_slice(&MAC);
    reply.extend_from_slice(&[
        0, 2, 0, 4, 0, 3, 0, 7, 0, 32, 0, 4, 0, 0, 2, 88, 0, 23, 0, 16,
    ]);
    let server = ip("2001:db8::54");
    reply.extend_from_slice(&server);
    let f = incoming(ip("fe80::1"), ip("fe80::11"), 64, 17, &reply);
    v.receive(SEC, &f, &mut capture).unwrap();
    assert_eq!(v.state.dns[2].ip, server);
    v.tick(2 * SEC, None, &mut capture);
    assert!(v.assigned(2 * SEC, ip("2001:db8:1::11")));
    // A without L confers an address and no implicit connected route.
    assert_eq!(v.route(4 * SEC, ip("2001:db8:1::42")), None);
    v.tick(601 * SEC, Some(89), &mut capture);
    assert_eq!(packets, [11, 11]);
}

#[test]
fn expires_during_final_observation_interval() {
    let mut v = ready();
    let mut data = ra(0, 0xc0)[54..].to_vec();
    data[23] = 2;
    data[27] = 2;
    v.receive(
        SEC,
        &incoming(ip("fe80::1"), ALL, 255, 58, &data),
        &mut |_| true,
    )
    .unwrap();
    v.tick(SEC, None, &mut |_| false);
    v.tick(2 * SEC + 1, None, &mut |_| true);
    assert!(v.state.addresses[SLAAC].submitted);
    v.tick(3 * SEC, None, &mut |_| true);
    assert_eq!(v.state.addresses[SLAAC].valid, 0);
    assert!(v.assigned(3 * SEC, ip("fe80::11")));
}

#[test]
fn multicast_query_requires_router_alert_and_valid_length() {
    let mut v = ready();
    let mut data = [0; 28];
    data[0] = 130;
    let mut f = incoming(ip("fe80::1"), ALL, 1, 58, &data);
    v.receive(2 * SEC, &f, &mut |_| true).unwrap();
    let mut reports = 0;
    v.tick(2 * SEC, None, &mut |f| {
        if f[20] == 0 && f[62] == 143 {
            reports += 1;
        }
        true
    });
    assert_eq!(reports, 1);
    f[57] = 0;
    assert!(v.receive(2 * SEC, &f, &mut |_| true).is_err());
    data[27] = 1;
    let f = incoming(ip("fe80::1"), ALL, 1, 58, &data);
    assert!(v.receive(2 * SEC, &f, &mut |_| true).is_err());
}

#[test]
fn cancelled_neighbor_lookups_do_not_exhaust_the_cache() {
    let mut v = ready();
    for i in 10..18 {
        let mut target = ip("fe80::");
        target[15] = i;
        assert_eq!(v.resolve(2 * SEC, target, &mut |_| true), Err(-11));
    }
    assert_eq!(v.resolve(2 * SEC, ip("fe80::42"), &mut |_| true), Err(-105));
    assert_eq!(v.resolve(3 * SEC, ip("fe80::42"), &mut |_| true), Err(-11));
}

#[test]
fn no_router_fallback_does_not_synthesize_routes() {
    let mut v = ready();
    for seconds in [5, 9, 13] {
        v.tick(seconds * SEC, Some(1), &mut |_| true);
    }
    assert_eq!(v.snapshot().dhcp, "soliciting");
    v.receive(13 * SEC, &dhcp(2, 1), &mut |_| true).unwrap();
    v.tick(13 * SEC, Some(2), &mut |_| true);
    v.receive(13 * SEC, &dhcp(7, 2), &mut |_| true).unwrap();
    v.tick(13 * SEC, None, &mut |_| true);
    v.tick(14 * SEC, None, &mut |_| true);
    assert!(v.assigned(14 * SEC, ip("2001:db8:1::77")));
    assert!(v.route(14 * SEC, ip("2001:db8:1::42")).is_none());
    v.receive(14 * SEC, &ra(0, 0x80), &mut |_| true).unwrap();
    assert!(v.route(14 * SEC, ip("2001:db8:1::42")).is_some());
}

#[test]
fn unauthenticated_slaac_reduction_and_router_withdrawal() {
    let mut v = ready();
    let mut data = ra(0, 0xc0)[54..].to_vec();
    data[20..24].copy_from_slice(&9000u32.to_be_bytes());
    v.receive(
        SEC,
        &incoming(ip("fe80::1"), ALL, 255, 58, &data),
        &mut |_| true,
    )
    .unwrap();
    v.tick(SEC, None, &mut |_| true);
    v.tick(2 * SEC, None, &mut |_| true);
    assert!(v.route(2 * SEC, ip("2001:db8:2::42")).is_some());
    data[7] = 0;
    data[20..28].fill(0);
    for seconds in [2, 3] {
        v.receive(
            seconds * SEC,
            &incoming(ip("fe80::1"), ALL, 255, 58, &data),
            &mut |_| true,
        )
        .unwrap();
        let a = v.state.addresses[SLAAC];
        assert_eq!(a.valid, 7202 * SEC);
        assert!(a.usable(seconds * SEC));
        assert_eq!(a.preferred, seconds * SEC);
        assert!(v.route(seconds * SEC, ip("2001:db8:2::42")).is_none());
        assert!(v.route(seconds * SEC, ip("2001:db8:1::42")).is_none());
    }
}

#[test]
fn report_and_stack_budgets() {
    let mut s = ready().snapshot();
    // Maximum printed address and timestamp widths in every occupied slot.
    let value = ip("2001:aaaa:bbbb:cccc:dddd:eeee:ffff:1111");
    for a in &mut s.addresses {
        *a = Address::tentative(value, 0, NEVER - 1, NEVER - 1);
        a.dad = NEVER;
    }
    for e in s
        .prefixes
        .iter_mut()
        .chain(&mut s.routers)
        .chain(&mut s.dns)
    {
        *e = Entry {
            ip: value,
            length: 128,
            until: NEVER - 1,
        };
    }
    s.error = Some("entropy unavailable");
    s.dhcp = "information-request";
    let mut text = String::new();
    s.write(&mut text).unwrap();
    assert!(text.len() <= 3200);
    // Leave room on the shared worker stack for IPv4 and the largest
    // possible inbound echo request, reply and TX staging buffer.
    assert!(size_of::<Ipv6>() <= 4096);
}

#[test]
fn backpressure_does_not_complete_or_reorder_neighbor_discovery() {
    let mut v = ready();
    let peer = ip("fe80::42");
    for step in 1..5 {
        assert_eq!(v.resolve(step * SEC, peer, &mut |_| false), Err(-11));
    }
    let mut count = 0;
    let mut capture = |f: &[u8]| {
        assert_eq!(f[54], 135);
        count += 1;
        true
    };
    for step in 5..8 {
        assert_eq!(v.resolve(step * SEC, peer, &mut capture), Err(-11));
        assert_eq!(v.resolve(step * SEC + 1, peer, &mut capture), Err(-11));
    }
    assert_eq!(v.resolve(8 * SEC, peer, &mut capture), Err(-110));
    assert_eq!(count, 3);
}

#[test]
fn late_server_lifetimes_start_at_reply() {
    let mut v = ready();
    v.receive(SEC, &ra(0x80, 0x80), &mut |_| true).unwrap();
    for s in [1, 2, 4, 8, 16] {
        v.tick(s * SEC, Some(1), &mut |_| true);
    }
    v.receive(16 * SEC, &dhcp(2, 1), &mut |_| true).unwrap();
    for s in [16, 17, 19, 23, 31] {
        v.tick(s * SEC, Some(2), &mut |_| true);
    }
    v.receive(31 * SEC, &dhcp(7, 2), &mut |_| true).unwrap();
    v.tick(31 * SEC, None, &mut |_| true);
    v.tick(32 * SEC, None, &mut |_| true);
    let a = v.state.addresses[MANAGED];
    assert!(a.usable(32 * SEC));
    assert_eq!((a.preferred, a.valid), (39 * SEC, 41 * SEC));
    for (s, phase) in [(34, "bound"), (35, "renewing"), (38, "rebinding")] {
        v.tick(s * SEC, Some(3), &mut |_| true);
        assert_eq!(v.snapshot().dhcp, phase);
    }
}

#[test]
fn late_other_flag_supersedes_only_fallback_discovery() {
    for requesting in [false, true] {
        let mut v = ready();
        for s in [5, 9, 13] {
            v.tick(s * SEC, Some(1), &mut |_| true);
        }
        if requesting {
            v.receive(13 * SEC, &dhcp(2, 1), &mut |_| true).unwrap();
            v.tick(13 * SEC, Some(2), &mut |_| true);
        }
        v.receive(14 * SEC, &ra(0x40, 0xc0), &mut |_| true).unwrap();
        let mut packets = Vec::new();
        v.tick(14 * SEC, Some(3), &mut |f| {
            if f[20] == 17 {
                packets.push(f[62]);
            }
            true
        });
        assert_eq!(packets, [11]);
        assert!(v.receive(14 * SEC, &dhcp(2, 1), &mut |_| true).is_err());
        assert!(v.receive(14 * SEC, &dhcp(7, 2), &mut |_| true).is_err());
    }
    let mut v = ready();
    for s in [5, 9, 13] {
        v.tick(s * SEC, Some(1), &mut |_| true);
    }
    v.receive(14 * SEC, &ra(0x80, 0x80), &mut |_| true).unwrap();
    v.receive(14 * SEC, &ra(0x40, 0xc0), &mut |_| true).unwrap();
    assert_eq!(v.snapshot().dhcp, "soliciting");
    v.receive(14 * SEC, &dhcp(2, 1), &mut |_| true).unwrap();
    assert_eq!(v.snapshot().dhcp, "requesting");
}
