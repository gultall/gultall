use crate::{
    buffer::Buffer,
    desktop::Result,
    system_report::{Report, Text},
};
use core::net::{Ipv4Addr, Ipv6Addr};
use gultall_settings::Settings;

pub const SECOND: u64 = 1_000_000_000;
const STALE: u64 = SECOND * 5 / 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Status {
    Disconnected,
    Unavailable,
    Configuring,
    Local,
    Active,
}

#[derive(Clone, Copy)]
pub struct Counters {
    pub id: u64,
    pub time: u64,
    pub rx: u64,
    pub tx: u64,
}

impl Counters {
    fn rates(self, old: Self) -> Option<(u64, u64)> {
        let elapsed = self.time.checked_sub(old.time)?;
        if self.id != old.id || elapsed == 0 || elapsed > STALE {
            return None;
        }
        let rate =
            |delta: u64| u64::try_from(delta as u128 * SECOND as u128 / elapsed as u128).ok();
        Some((
            rate(self.rx.checked_sub(old.rx)?)?,
            rate(self.tx.checked_sub(old.tx)?)?,
        ))
    }
}

pub struct Nic {
    pub counters: Counters,
    pub rates: Option<(u64, u64)>,
    pub mac: Text<17>,
    pub state4: Text<32>,
    pub state6: Text<32>,
    pub address4: Option<Ipv4Addr>,
    pub addresses: Buffer<Ipv6Addr>,
    pub status: Status,
}

fn status(carrier: Option<bool>, fault: bool, v4: Option<Ipv4Addr>, v6: &[Ipv6Addr]) -> Status {
    if fault {
        Status::Unavailable
    } else if carrier == Some(false) {
        Status::Disconnected
    } else if v4.is_some_and(|a| !a.is_link_local())
        || v6.iter().any(|a| !a.is_unicast_link_local())
    {
        Status::Active
    } else if v4.is_some() || !v6.is_empty() {
        Status::Local
    } else {
        Status::Configuring
    }
}

impl Nic {
    fn parse(line: &[u8], old: &[Counters]) -> Result<Self> {
        let object = Settings::from_jsonc(line)?;
        let number = |key| -> Result<u64> { object.unsigned(key)?.ok_or(-22) };
        let counters = Counters {
            id: number("id")?,
            time: number("sampled_at_ns")?,
            rx: number("rx_bytes")?,
            tx: number("tx_bytes")?,
        };
        let rates = old
            .iter()
            .find(|o| o.id == counters.id)
            .and_then(|o| counters.rates(*o));
        let carrier = object.value("carrier").ok_or(-22)?;
        let carrier = if carrier.is_null() {
            None
        } else {
            Some(carrier.boolean()?)
        };
        let fault = !object.value("last_error").ok_or(-22)?.is_null();
        let mac = Text::from_bytes(object.string("mac")?.ok_or(-22)?).ok_or(-22)?;
        let state = |key| -> Result<Text<32>> {
            Text::from_bytes(
                object
                    .object(key)?
                    .ok_or(-22)?
                    .string("state")?
                    .ok_or(-22)?,
            )
            .ok_or(-22)
        };
        let state4 = state("ipv4")?;
        let state6 = state("ipv6")?;
        // Acquiring interfaces can omit the unassigned address.
        let address4 = object
            .value("ipv4")
            .ok_or(-22)?
            .member("address")?
            .filter(|address| !address.is_null())
            .map(|address| -> Result<Ipv4Addr> {
                core::str::from_utf8(address.string().ok_or(-22)?)
                    .map_err(|_| -22)?
                    .parse()
                    .map_err(|_| -22)
            })
            .transpose()?;
        let mut addresses = Buffer::new();
        for entry in object
            .value("ipv6")
            .ok_or(-22)?
            .member("addresses")?
            .ok_or(-22)?
            .array()?
        {
            let ip = entry
                .member("address")?
                .and_then(|a| a.string())
                .ok_or(-22)?;
            addresses.reserve_additional(1)?;
            addresses.push(
                core::str::from_utf8(ip)
                    .map_err(|_| -22)?
                    .parse()
                    .map_err(|_| -22)?,
            );
        }
        let status = status(carrier, fault, address4, &addresses);
        Ok(Self {
            counters,
            rates,
            mac,
            state4,
            state6,
            address4,
            addresses,
            status,
        })
    }
}

pub struct Sample {
    pub nics: Buffer<Nic>,
    start: u64,
}
impl Sample {
    pub fn read(start: u64, baseline: &mut Buffer<Counters>) -> Result<Self> {
        let mut report = Report::array(b"/sys/network", b"{\"version\":2,\"interfaces\":[")?;
        let mut line = [0u8; 4096];
        let mut nics = Buffer::new();
        while let Some(len) = report.next(&mut line)? {
            let nic = Nic::parse(&line[..len], baseline)?;
            nics.reserve_additional(1)?;
            nics.push(nic);
        }
        baseline.clear();
        baseline.reserve(nics.len())?;
        for nic in nics.iter() {
            baseline.push(nic.counters);
        }
        Ok(Self { nics, start })
    }
    pub fn fresh(&self, now: u64) -> bool {
        now.saturating_sub(self.start) <= STALE
    }
    pub fn status(&self) -> Status {
        self.nics
            .iter()
            .map(|nic| nic.status)
            .max()
            .unwrap_or(Status::Disconnected)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn parse_nested_report_and_ignore_unrelated_objects() {
        let line = br#"{
            "id":9, "mac":"52:54:00:12:34:56", "carrier":null, "sampled_at_ns":5000000000,
            "ipv4":{"state":"selecting"},
            "ipv6":{"state":"configured","addresses":[
                {"address":"fe80::1","origin":"link-local"},
                {"address":"2001:db8::a","origin":"slaac"}
            ],"routers":[{"address":"fe80::2"}]},
            "rx_bytes":20, "tx_bytes":12, "last_error":null
        }"#;
        let nic = Nic::parse(line, &[]).unwrap();
        assert_eq!(nic.status, Status::Active);
        assert_eq!(nic.addresses.len(), 2);
        assert_eq!(nic.address4, None);
        assert_eq!(nic.rates, None);
        let baseline = [Counters {
            id: 9,
            time: 4 * SECOND,
            rx: 15,
            tx: 11,
        }];
        assert_eq!(Nic::parse(line, &baseline).unwrap().rates, Some((5, 1)));
        assert!(Nic::parse(&line[..line.len() - 1], &baseline).is_err());
    }
    #[test]
    fn measured_time_and_discontinuities() {
        let old = Counters {
            id: 1,
            time: SECOND,
            rx: 24,
            tx: 18,
        };
        let now = Counters {
            time: SECOND * 5 / 2,
            rx: 30,
            ..old
        };
        assert_eq!(now.rates(old), Some((4, 0)));
        for invalid in [
            old,
            Counters { id: 2, ..now },
            Counters { time: 0, ..now },
            Counters {
                time: 4 * SECOND,
                ..now
            },
            Counters { tx: 17, ..now },
        ] {
            assert_eq!(invalid.rates(old), None);
        }
    }
    #[test]
    fn addresses_in_either_family_drive_activity() {
        assert_eq!(status(None, false, None, &[]), Status::Configuring);
        assert_eq!(status(Some(false), false, None, &[]), Status::Disconnected);
        assert_eq!(status(None, true, None, &[]), Status::Unavailable);
        let local = "fe80::42".parse().unwrap();
        assert_eq!(status(None, false, None, &[local]), Status::Local);
        assert_eq!(
            status(None, false, Some("192.0.2.1".parse().unwrap()), &[local]),
            Status::Active
        );
        assert_eq!(
            status(None, false, None, &[local, "2001:db8::42".parse().unwrap()]),
            Status::Active
        );
    }
}
