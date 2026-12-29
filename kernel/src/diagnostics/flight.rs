//! Only fixed-size, replay-safe values. No callbacks, references to tasks,
//! allocation, formatting or wakeups on the recording path.
use crate::sync::Lock;
use core::sync::atomic::{AtomicBool, AtomicU64, Ordering::Relaxed};
use gultall_core::{Error, block::BlockError, flight::History};

#[derive(Clone, Copy, Debug)]
pub(crate) enum Event {
    #[cfg_attr(feature = "qualification", allow(dead_code))]
    State(&'static str),
    Lost(&'static str),
    Io {
        op: &'static str,
        lba: u64,
        bytes: usize,
        error: Option<BlockError>,
    },
    #[cfg_attr(feature = "qualification", allow(dead_code))]
    Usb {
        phase: &'static str,
        endpoint: u8,
        port: u8,
        uas: bool,
        slot: u8,
        op: &'static str,
        cause: Error,
        portsc: u32,
        usbsts: u32,
    },
    Fault {
        thread: u64,
        vector: u64,
        reason: &'static str,
    },
}

#[derive(Clone, Copy)]
pub(crate) struct Record {
    pub ns: u64,
    pub event: Event,
}

// Budget the history independently of event layout changes.
pub(crate) const COUNT: usize = (256 * 1024) / size_of::<Option<Record>>();
pub(crate) static LOG: Lock<History<Record, COUNT>> = Lock::new(History::empty());
pub(crate) static MISSED: AtomicU64 = AtomicU64::new(0);
pub(crate) static STORAGE: AtomicBool = AtomicBool::new(false);

pub(crate) fn configure() {
    for word in crate::boot::options() {
        if let Some(value) = word.strip_prefix(b"flight-recorder=") {
            for item in value.split(|b| *b == b',') {
                match item {
                    b"all" | b"storage" => STORAGE.store(true, Relaxed),
                    _ => crate::klog::public!("Boot warning: unknown flight recorder category"),
                }
            }
        }
    }
}

pub(crate) fn record(event: Event) {
    let Some(mut log) = LOG.try_lock() else {
        MISSED.fetch_add(1, Relaxed);
        return;
    };
    let last = log.get(log.end().wrapping_sub(1)).map_or(0, |r| r.ns);
    let ns = crate::clock::monotonic_ns().unwrap_or(last).max(last);
    let protect = matches!(
        event,
        Event::Lost(_)
            | Event::Usb { .. }
            | Event::Io {
                error: Some(BlockError::DeviceLost | BlockError::Io),
                ..
            }
    );
    log.push(Record { ns, event }, protect);
}

macro_rules! flight_record {
    ($event:expr) => {
        $crate::flight::record($event)
    };
}
pub(crate) use flight_record;
