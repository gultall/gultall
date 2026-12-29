//! Snapshot navigation is independent of processes and filesystem access.
//! Hardware writers run only on the existing graphics worker.
use crate::{
    flight::{self, Event, Record},
    graphics::Mode,
    sync::Lock,
};
use core::fmt::{self, Write};
use core::sync::atomic::{AtomicU64, Ordering};

#[derive(Clone, Copy, Default)]
struct View {
    page: u16,
    skip: usize,
    pan: usize,
    end: u64,
    messages: u64,
    system: Option<&'static str>,
    data: Option<&'static str>,
}
static VIEW: Lock<View> = Lock::new(View {
    page: 0,
    skip: 0,
    pan: 0,
    end: 0,
    messages: 0,
    system: None,
    data: None,
});
pub(crate) static REVISION: AtomicU64 = AtomicU64::new(0);

fn refresh(view: &mut View) {
    view.end = flight::LOG.lock().end();
    view.messages = crate::klog::diagnostic_end();
    view.skip = 0;
    view.pan = 0;
}
fn changed() {
    REVISION.fetch_add(1, Ordering::Release);
    crate::graphics::wake_diagnostics();
}

pub(crate) fn lost(system: bool, cause: &'static str) {
    let mut view = VIEW.lock();
    if system {
        if view.system.is_some() {
            return;
        }
        view.system = Some(cause);
        view.page = 1;
    } else {
        view.data = Some(cause);
        if view.page == 0 {
            return;
        }
    }
    refresh(&mut view);
    drop(view);
    changed();
}

pub(crate) fn active() -> bool {
    VIEW.lock().page != 0
}

/// Only validated physical key makes reach this entry point.
pub(crate) fn key(code: u16, modifiers: u32) -> bool {
    let mut view = VIEW.lock();
    if view.page == 0 {
        if code != 87 || modifiers & 12 == 0 || modifiers & 48 == 0 {
            return false;
        }
        view.page = 1;
        refresh(&mut view);
    } else {
        match code {
            1 => view.page = 0,
            59..=63 => {
                view.page = code - 58;
                refresh(&mut view);
            }
            103 | 104 => {
                let limit = if view.page == 2 {
                    view.messages
                } else {
                    view.end
                };
                view.skip = (view.skip + if code == 103 { 1 } else { 10 })
                    .min(limit.saturating_sub(1) as usize);
            }
            108 | 109 => view.skip = view.skip.saturating_sub(if code == 108 { 1 } else { 10 }),
            105 => view.pan = view.pan.saturating_sub(24),
            106 => view.pan = (view.pan + 24).min(504),
            107 => refresh(&mut view),
            _ => return true,
        }
    }
    drop(view);
    changed();
    true
}

struct Line {
    text: [u8; 192],
    len: usize,
    pan: usize,
}
impl Write for Line {
    fn write_str(&mut self, s: &str) -> fmt::Result {
        for b in s.bytes() {
            if self.pan != 0 {
                self.pan -= 1;
                continue;
            }
            if self.len == self.text.len() {
                break;
            }
            self.text[self.len] = b;
            self.len += 1;
        }
        Ok(())
    }
}
impl Line {
    fn record(&mut self, r: Record) -> fmt::Result {
        write!(self, "{:>9} ", r.ns / 1_000_000)?;
        match r.event {
            Event::State(s) => self.write_str(s),
            Event::Lost(s) => write!(self, "LOST  {s}"),
            Event::Fault {
                thread,
                vector,
                reason,
            } => write!(
                self,
                "Fault  thread {thread}  vector {vector}  reason {reason}"
            ),
            Event::Usb {
                phase,
                endpoint,
                port,
                uas,
                slot,
                op,
                cause,
                portsc,
                usbsts,
            } => write!(
                self,
                "{} {op} {cause:?} port {port} slot {slot} {phase} ep{endpoint} PORTSC={portsc:08x} USBSTS={usbsts:08x}",
                if uas { "UAS" } else { "BOT" }
            ),
            Event::Io {
                op,
                lba,
                bytes,
                error,
            } => {
                write!(self, "{op}  LBA {lba}  {bytes} bytes  ")?;
                if let Some(error) = error {
                    write!(self, "{error:?}")
                } else {
                    self.write_str("OK")
                }
            }
        }
    }
}

impl View {
    fn line(&self, row: usize, line: &mut Line, cursor: &mut u64, skip: &mut usize) -> fmt::Result {
        let name = [
            "",
            "Overview",
            "Kernel log",
            "Flight recorder",
            "Storage",
            "Process faults",
        ][self.page as usize];
        match row {
            0 => {
                return write!(
                    line,
                    " GULTALL   /   {name}    |    Snapshot in ms, newest first"
                );
            }
            1 => {
                return write!(
                    line,
                    " F1 Overview   F2 Log   F3 Events   F4 Storage   F5 Faults"
                );
            }
            2 => return write!(line, " Arrows scroll   PgUp/PgDn   End refresh   Esc close"),
            3 => {
                return match (self.system, self.data) {
                    (Some(s), _) => write!(line, " SYSTEM DISK LOST    {s}"),
                    (_, Some(s)) => write!(line, " DATA DISK LOST    {s}"),
                    _ => line.write_str(" No permanent boot volume loss reported"),
                };
            }
            4 => {
                let evicted = flight::LOG.lock().oldest();
                return write!(
                    line,
                    " Events {}   Evicted {}   Dropped {}   Column {}",
                    self.end,
                    evicted,
                    flight::MISSED.load(Ordering::Relaxed),
                    self.pan + 1
                );
            }
            _ => (),
        }
        line.pan = self.pan;
        if self.page == 1 {
            if row == 5 {
                return line.write_str(" First storage failure");
            }
            if row == 6 {
                let first = flight::LOG.lock().first();
                return if let Some(r) = first {
                    line.record(r)
                } else {
                    line.write_str("          None recorded")
                };
            }
            if row == 7 {
                return line.write_str(" Recent events");
            }
        }

        while *cursor > 0 {
            *cursor -= 1;
            if self.page == 2 {
                if *skip != 0 {
                    *cursor = cursor.saturating_sub(*skip as u64);
                    *skip = 0;
                }
                return crate::klog::diagnostic_line(*cursor, line);
            }
            let record = flight::LOG.lock().get(*cursor);
            let Some(r) = record else {
                *cursor = 0;
                return line.write_str(" [earlier events evicted]");
            };
            let fault = matches!(r.event, Event::Fault { .. });
            if (self.page == 4 && fault) || (self.page == 5 && !fault) {
                continue;
            }
            if *skip != 0 {
                *skip -= 1;
                continue;
            }
            return line.record(r);
        }
        Ok(())
    }
}

/// Render bounded row spans directly to the worker's scanout or DMA backing.
pub(crate) fn draw(mode: Mode, emit: impl FnMut(usize, &[u8])) {
    let view = *VIEW.lock();
    if view.page == 0 {
        return;
    }
    let mut cursor = if view.page == 2 {
        view.messages
    } else {
        view.end
    };
    let mut skip = view.skip;
    render(
        mode,
        view.system.is_some() || view.data.is_some(),
        |row, line| view.line(row, line, &mut cursor, &mut skip),
        emit,
    );
}

/// init can fault before a graphics worker gets CPU time. On that panic
/// path use only a best-effort, copied snapshot, without navigating history.
pub(crate) fn fatal_loss() -> Option<&'static str> {
    crate::block::system_lost().then(|| {
        VIEW.try_lock()
            .and_then(|v| v.system)
            .unwrap_or("Backing device unavailable")
    })
}

pub(crate) fn fatal(
    mode: Mode,
    cause: &'static str,
    message: &str,
    emit: impl FnMut(usize, &[u8]),
) {
    let first = flight::LOG.try_lock().and_then(|log| log.first());
    render(
        mode,
        true,
        |row, line| match row {
            0 => line.write_str(" GULTALL   /   Fatal kernel error"),
            1 => write!(line, " {message}"),
            2 => line.write_str(" Photograph this screen before resetting the machine."),
            3 => write!(line, " SYSTEM DISK LOST    {cause}"),
            5 => line.write_str(" First storage failure (ms since boot)"),
            6 => {
                if let Some(r) = first {
                    line.record(r)
                } else {
                    line.write_str(" Record unavailable")
                }
            }
            _ => Ok(()),
        },
        emit,
    );
}

fn render(
    mode: Mode,
    lost: bool,
    mut text: impl FnMut(usize, &mut Line) -> fmt::Result,
    mut emit: impl FnMut(usize, &[u8]),
) {
    let width = mode.width as usize;
    let height = mode.height as usize;
    let scale = (width / 1000).min(height / 650).clamp(1, 3);
    let cell = 12 * scale;
    let pitch = 20 * scale;
    let rows = height.div_ceil(pitch);
    for row in 0..rows {
        let mut line = Line {
            text: [b' '; 192],
            len: 0,
            pan: 0,
        };
        let _ = text(row, &mut line);
        let (bg, fg) = match row {
            0 => ([90, 68, 22], [255, 255, 255]),
            1 | 2 => ([52, 41, 26], [236, 216, 171]),
            3 if lost => ([38, 38, 145], [255, 255, 255]),
            3 => ([52, 66, 21], [220, 255, 170]),
            _ => ([32, 24, 16], [233, 230, 220]),
        };
        for y in row * pitch..((row + 1) * pitch).min(height) {
            let gy = (y % pitch) / scale;
            let mut span = [0u8; 512];
            for start in (0..width).step_by(128) {
                let n = (width - start).min(128);
                for (i, pixel) in span[..n * 4].as_chunks_mut::<4>().0.iter_mut().enumerate() {
                    let x = start + i;
                    let c = x / cell;
                    let a = if c < line.len && (2..18).contains(&gy) {
                        gultall_core::terminal_font::glyph(line.text[c], row == 0 || row == 3)
                            [(gy - 2) * 12 + x % cell / scale] as u32
                    } else {
                        0
                    };
                    for k in 0..3 {
                        pixel[k] = ((bg[k] * (255 - a) + fg[k] * a) / 255) as u8;
                    }
                }
                emit((y * width + start) * 4, &span[..n * 4]);
            }
        }
    }
}
