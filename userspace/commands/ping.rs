//! One interruptible, kernel-mediated echo operation at a time.
use gultall_syscall as p;
use std::io::{self, Write};
use std::net::IpAddr;
use std::process::ExitCode;

const SECOND: u64 = 1_000_000_000;
const USAGE: &str = "Usage: ping [-4 | -6] [-c COUNT] ADDRESS";
const HELP: &str = "Send a unicast ICMP probe every second. Use a numeric address.
  -4, -6     Require IPv4 or IPv6 respectively
  -c COUNT   Stop after COUNT probes, otherwise continue until Ctrl+C
For link-local IPv6 append % and the interface ID, e.g. fe80::42%1.";

struct Target {
    address: IpAddr,
    interface: u64,
    count: Option<u64>,
}

fn positive(s: &str) -> Option<u64> {
    if !s.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    s.parse().ok().filter(|&n| n > 0)
}

fn parse<'a>(mut args: impl Iterator<Item = &'a str>) -> Option<Target> {
    let mut count = None;
    let mut family = None;
    let name = loop {
        match args.next()? {
            "-4" if family.is_none() => family = Some(true),
            "-6" if family.is_none() => family = Some(false),
            "-c" if count.is_none() => count = Some(positive(args.next()?)?),
            name => break name,
        }
    };
    if args.next().is_some() {
        return None;
    }
    let (literal, interface) = match name.split_once('%') {
        Some((ip, id)) => (ip, positive(id)?),
        None => (name, 0),
    };
    let address = literal.parse::<IpAddr>().ok()?;
    if family.is_some_and(|v4| v4 != address.is_ipv4())
        || address.is_multicast()
        || address.is_unspecified()
        || matches!(address, IpAddr::V4(ip) if ip.is_broadcast() || interface != 0)
        || matches!(address, IpAddr::V6(ip) if ip.is_unicast_link_local() && interface == 0)
    {
        return None;
    }
    Some(Target {
        address,
        interface,
        count,
    })
}

fn diagnostic(code: i64) -> &'static str {
    match code {
        -13 => "permission denied",
        -19 => "no network interface",
        -100 => "network down",
        -101 => "no route to destination",
        -11 | -12 => "network resources unavailable",
        -22 => "invalid destination",
        _ => "probe failed",
    }
}

fn run(
    target: Target,
    out: &mut impl Write,
    now: impl Fn() -> u64,
    sleep: impl Fn(u64) -> i64,
    mut echo: impl FnMut(&mut p::IcmpEcho) -> i64,
) -> io::Result<u8> {
    let mut destination = [0; 16];
    match target.address {
        IpAddr::V4(ip) => destination[..4].copy_from_slice(&ip.octets()),
        IpAddr::V6(ip) => destination = ip.octets(),
    }
    let mut sent = 0u64;
    let mut received = 0u64;
    let mut start_at = 0;
    while target.count != Some(sent) {
        let mut probe = p::IcmpEcho {
            version: 1,
            family: if target.address.is_ipv4() { 4 } else { 6 },
            interface: target.interface,
            destination,
            timeout_ms: 3000,
            sequence: sent.wrapping_add(1) as u16,
            ttl: 0,
            reserved: 0,
            rtt_ns: 0,
        };
        let start = loop {
            let now = now();
            if now >= start_at {
                break now;
            }
            if sleep(start_at - now) < 0 {
                return Ok(2);
            }
        };
        let result = echo(&mut probe);
        start_at = start.saturating_add(SECOND);
        sent += 1;
        match result {
            0 => {
                received += 1;
                write!(out, "{}", target.address)?;
                if target.interface != 0 {
                    write!(out, "%{}", target.interface)?;
                }
                writeln!(
                    out,
                    " seq={} ttl={} time={}.{:03} ms",
                    probe.sequence,
                    probe.ttl,
                    probe.rtt_ns / 1_000_000,
                    probe.rtt_ns / 1000 % 1000
                )?;
            }
            -110 => writeln!(out, "Request timeout for seq={}", probe.sequence)?,
            error => {
                writeln!(io::stderr(), "ping: {} ({error})", diagnostic(error))?;
                return Ok(2);
            }
        }
        out.flush()?;
    }
    let loss = (sent - received) as u128 * 100 / sent as u128;
    writeln!(out, "{sent} sent, {received} received, {loss}% loss")?;
    out.flush()?;
    Ok(u8::from(received == 0))
}

fn main() -> ExitCode {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args.len() == 1 && (args[0] == "-h" || args[0] == "--help") {
        return ExitCode::from(if writeln!(io::stdout(), "{USAGE}\n{HELP}").is_ok() {
            0
        } else {
            2
        });
    }
    let Some(target) = parse(args.iter().map(|arg| arg.to_str().unwrap_or(""))) else {
        let _ = writeln!(io::stderr(), "{USAGE}");
        return ExitCode::from(2);
    };
    let result = run(
        target,
        &mut io::stdout().lock(),
        p::monotonic_time,
        p::nanosleep,
        |probe| {
            // SAFETY: the exclusive descriptor and inline address remain live
            // and resident until the syscall returns.
            unsafe { p::icmp_echo(probe) }
        },
    );
    ExitCode::from(result.unwrap_or(2))
}

#[test]
fn literals_and_constraints() {
    let parse_line = |input: &str| parse(input.split_whitespace());
    let target = parse_line("-6 -c 3 fe80::42%7").unwrap();
    assert_eq!(target.interface, 7);
    assert_eq!(target.count, Some(3));
    assert!(parse_line("192.0.2.42").unwrap().address.is_ipv4());
    assert!(parse_line("-c 123 2001:db8::42").unwrap().address.is_ipv6());
    for invalid in [
        "",
        "-6 192.0.2.42",
        "-4 ::1",
        "fe80::42",
        "fe80::42%0",
        "fe80::42%abc",
        "192.0.2.42%1",
        "::",
        "0.0.0.0",
        "ff02::1%1",
        "255.255.255.255",
        "224.0.0.1",
        "peer",
        "-c 0 ::1",
        "-c -5 ::1",
        "-c 3 -c 4 ::1",
        "::1 ::1",
    ] {
        assert!(parse_line(invalid).is_none(), "{invalid}");
    }
}

#[test]
fn loss_and_spacing_after_delayed_replies() {
    use std::cell::Cell;
    for reply in [true, false] {
        let mut output = Vec::new();
        let clock = Cell::new(0);
        let mut starts = Vec::new();
        let result = run(
            parse(["-c", "3", "fe80::42%7"].into_iter()).unwrap(),
            &mut output,
            || clock.get(),
            |wait| {
                clock.set(clock.get() + wait);
                0
            },
            |probe| {
                starts.push(clock.get());
                assert_eq!(probe.interface, 7);
                assert_eq!(probe.family, 6);
                assert_eq!(probe.sequence as usize, starts.len());
                assert_eq!(probe.destination[15], 0x42);
                if reply {
                    probe.ttl = 61;
                    probe.rtt_ns = if probe.sequence == 1 {
                        2 * SECOND
                    } else {
                        250_000
                    };
                    clock.set(clock.get() + probe.rtt_ns);
                    0
                } else {
                    clock.set(clock.get() + 3 * SECOND);
                    -110
                }
            },
        )
        .unwrap();
        let text = String::from_utf8(output).unwrap();
        if reply {
            assert_eq!(result, 0);
            assert_eq!(starts, [0, 2 * SECOND, 3 * SECOND]);
            assert!(text.contains("fe80::42%7 seq=2 ttl=61 time=0.250 ms"));
            assert!(text.ends_with("3 sent, 3 received, 0% loss\n"));
        } else {
            assert_eq!(result, 1);
            assert_eq!(starts, [0, 3 * SECOND, 6 * SECOND]);
            assert!(text.ends_with("3 sent, 0 received, 100% loss\n"));
        }
    }
}
