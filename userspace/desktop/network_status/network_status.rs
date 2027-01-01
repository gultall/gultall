//! Login-scoped read-only network activity. Sampling, tray IPC and the
//! optional details surface can block independently.
#![cfg_attr(not(test), no_std)]

#[path = "../../libraries/buffer.rs"]
mod buffer;
#[path = "../../libraries/desktop.rs"]
mod desktop;
#[path = "../../libraries/desktop_client.rs"]
mod desktop_client;
#[path = "../../libraries/desktop_geometry.rs"]
mod desktop_geometry;
#[path = "../../libraries/fs.rs"]
#[allow(dead_code)]
mod fs;
#[path = "../../../core/src/jsonc.rs"]
#[allow(dead_code)]
mod jsonc;
mod model;
#[path = "../../libraries/system_report.rs"]
#[allow(dead_code)]
mod system_report;
#[path = "../../libraries/tray_wire.rs"]
mod tray_wire;
#[path = "../../libraries/ui_font.rs"]
#[allow(dead_code)]
mod ui_font;
mod window;

use buffer::Buffer;
use core::{
    cell::UnsafeCell,
    sync::atomic::{AtomicBool, AtomicU8, Ordering},
};
use desktop::*;
use gultall_syscall as p;
use model::{SECOND, Sample, Status};
use tray_wire::{Event, Icon, Item};

const TITLE: &[u8] = b"Network Activity";
static INVOKED: AtomicBool = AtomicBool::new(false);
static STATE: AtomicU8 = AtomicU8::new(Status::Unavailable as u8);

fn icon(status: Status) -> Result<Icon> {
    // A monitor with a status glyph. Shapes distinguish states without color.
    let (color, glyph) = match status {
        Status::Active => (0xff65e499, [1, 2, 18, 12, 4]),
        Status::Local => (0xff67cffa, [16, 16, 16, 16, 31]),
        Status::Configuring => (0xffffca53, [0, 0, 21, 0, 0]),
        Status::Disconnected => (0xffff8278, [17, 10, 4, 10, 17]),
        Status::Unavailable => (0xffc4ced9, [14, 17, 6, 0, 4]),
    };
    let mut pixels = [0; tray_wire::PIXELS];
    for y in 1..15 {
        for x in 1..15 {
            pixels[y * 16 + x] = if (y <= 11 && (x == 1 || x == 14 || y == 1 || y == 11))
                || ((7..=8).contains(&x) && y >= 12)
                || (y == 14 && (4..12).contains(&x))
            {
                0xffe6eef5
            } else if (4..=8).contains(&y)
                && (6..=10).contains(&x)
                && glyph[y - 4] & (1 << (10 - x)) != 0
            {
                color
            } else if y <= 11 {
                0xff122032
            } else {
                0
            };
        }
    }
    let mut icon = Icon::new(pixels);
    icon.add(Item {
        icon: menu_icon::MenuIcon::Generic,
        action: 1,
        enabled: true,
        label: desktop_geometry::Title::new(TITLE).ok_or(-22)?,
    })?;
    Ok(icon)
}

fn serve_tray() -> Result<()> {
    let directory = login_directory()?;
    let client = tray_wire::Client::connect(directory.0)?;
    let mut published = None;
    let mut heartbeat = 0;
    loop {
        let now = p::monotonic_time();
        let current = STATE.load(Ordering::Acquire);
        if published != Some(current) {
            let status = [
                Status::Active,
                Status::Local,
                Status::Configuring,
                Status::Disconnected,
            ]
            .into_iter()
            .find(|s| *s as u8 == current)
            .unwrap_or(Status::Unavailable);
            client.put(&icon(status)?)?;
            published = Some(current);
        }
        if now >= heartbeat {
            client.heartbeat()?;
            heartbeat = now.saturating_add(2 * SECOND);
        }
        while let Some(event) = client.poll()? {
            match event {
                Event::Invoke(0 | 1) => INVOKED.store(true, Ordering::Release),
                Event::Reply { code, .. } => {
                    status(code)?;
                }
                Event::Invoke(_) => return Err(-74),
            }
        }
        sleep(50_000_000)?;
    }
}

entry!(tray_entry, tray_worker);
extern "C" fn tray_worker(_: u64) -> ! {
    loop {
        let _ = serve_tray();
        if sleep(SECOND).is_err() {
            thread_exit();
        }
    }
}

// A single producer and consumer transfer ownership of all sample mappings.
// The producer writes only when empty and the consumer takes only when full.
struct Mailbox {
    full: AtomicBool,
    sample: UnsafeCell<Option<Sample>>,
}
// SAFETY: acquire/release handoff in both directions. No reference into the
// cell escapes a transfer and samples own private, process-wide VM mappings.
unsafe impl Sync for Mailbox {}
static NEXT: Mailbox = Mailbox {
    full: AtomicBool::new(false),
    sample: UnsafeCell::new(None),
};

entry!(sample_entry, sample_worker);
extern "C" fn sample_worker(_: u64) -> ! {
    let mut baseline = Buffer::new();
    loop {
        let start = p::monotonic_time();
        let sample = Sample::read(start, &mut baseline).ok();
        if sample.is_none() {
            baseline.clear();
        }
        if !NEXT.full.load(Ordering::Acquire) {
            // SAFETY: this is the only producer and the consumer released the empty slot.
            unsafe {
                *NEXT.sample.get() = sample;
            }
            NEXT.full.store(true, Ordering::Release);
        }
        if sleep_until(start.saturating_add(SECOND)).is_err() {
            break;
        }
    }
    drop(baseline);
    thread_exit()
}

fn run(startup: &p::Startup) -> Result<()> {
    let directory = application_directory(startup)?;
    let _sample = thread_with_stack(sample_entry, 0, 64 * 1024)?;
    let _tray = thread_with_stack(tray_entry, 0, 64 * 1024)?;
    let mut sample: Option<Sample> = None;
    let mut details: Option<window::Details> = None;
    loop {
        let mut changed = NEXT.full.load(Ordering::Acquire);
        if changed {
            // SAFETY: sole consumer owns the slot until it publishes empty.
            sample = unsafe { (*NEXT.sample.get()).take() };
            NEXT.full.store(false, Ordering::Release);
        }
        let now = p::monotonic_time();
        if sample.as_ref().is_some_and(|s| !s.fresh(now)) {
            sample = None;
            changed = true;
        }
        if changed {
            STATE.store(
                sample.as_ref().map_or(Status::Unavailable, Sample::status) as u8,
                Ordering::Release,
            );
        }
        if INVOKED.swap(false, Ordering::AcqRel) {
            // Public desktop clients cannot raise a background surface. Reopen
            // just this view at its previous extent and scroll position.
            let previous = details.take().map(|view| view.placement());
            details = window::Details::open(directory.0, startup, previous).ok();
        }
        if let Some(view) = details.as_mut()
            && !matches!(view.update(sample.as_ref(), changed), Ok(true))
        {
            details = None;
        }
        sleep(if details.is_some() {
            30_000_000
        } else {
            100_000_000
        })?;
    }
}

entry!(ui_entry, ui_worker);
extern "C" fn ui_worker(startup: u64) -> ! {
    // SAFETY: payload_main retains the startup record throughout join.
    let result = run(unsafe { &*(startup as *const p::Startup) });
    p::exit_status(u32::from(result.is_err()))
}

#[unsafe(no_mangle)]
extern "C" fn payload_main(startup: &p::Startup) -> i32 {
    match thread_with_stack(ui_entry, startup as *const _ as u64, 128 * 1024) {
        Ok(handle) => i32::from(join(&handle).is_err()),
        Err(_) => 1,
    }
}

#[cfg(not(test))]
#[panic_handler]
fn panic(info: &core::panic::PanicInfo<'_>) -> ! {
    panic_log("network-status", info)
}
