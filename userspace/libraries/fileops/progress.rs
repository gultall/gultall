use crate::buffer::Buffer;
use crate::fileops::meter::*;
use crate::fileops::work::{Control, Job, Request};
use crate::{
    desktop::*,
    desktop_client::{Client, UploadError, WindowEvents},
    file_ui::{self, FACE, INK, INSET, Line, MUTED, Paint, rect},
};
use core::{fmt::Write, sync::atomic::Ordering};
use gultall_syscall as p;
use gultall_text::Font;
pub(crate) struct Frame {
    size: (usize, usize),
    serial: Option<u64>,
    next: Mapping,
    previous: Mapping,
    valid: bool,
}

impl Frame {
    pub(crate) fn new(size: (usize, usize), serial: Option<u64>) -> Result<Self> {
        let bytes = size.0 * size.1 * size_of::<u32>();
        Ok(Self {
            size,
            serial,
            next: Mapping::new(bytes)?,
            previous: Mapping::new(bytes)?,
            valid: false,
        })
    }

    pub(crate) fn matches(&self, size: (usize, usize), serial: Option<u64>) -> bool {
        self.size == size && self.serial == serial
    }

    pub(crate) fn paint<'a>(&'a mut self, font: &'a mut Font) -> Paint<'a> {
        Paint {
            pixels: pixels(&mut self.next, self.size.0 * self.size.1),
            size: self.size,
            font,
        }
    }

    pub(crate) fn publish<E: crate::desktop_client::WindowEvents>(
        &mut self,
        client: &Client<E>,
    ) -> core::result::Result<(), UploadError> {
        let (width, height) = self.size;
        let count = width * height;
        let next = pixels(&mut self.next, count);
        if self.valid {
            if let Some(area) = frame_damage(pixels(&mut self.previous, count), next, width) {
                client.publish_patch(area, |i| {
                    next[(area.y + i / area.width) * width + area.x + i % area.width]
                })?;
            }
        } else {
            client.publish_image(width, height, |i| next[i])?;
            self.valid = true;
        }
        core::mem::swap(&mut self.next, &mut self.previous);
        Ok(())
    }
}

fn pixels(mapping: &mut Mapping, count: usize) -> &mut [u32] {
    // SAFETY: Frame owns an aligned private mapping for exactly this extent.
    unsafe { core::slice::from_raw_parts_mut(mapping.ptr.as_ptr().cast(), count) }
}

const SECOND: u64 = 1_000_000_000;
const COMPACT: usize = 114;
const EXPANDED: usize = 188;

fn amount(n: u64) -> Line {
    let mut line = Line::new();
    for (unit, label) in [(1_000_000_000, "GB"), (1_000_000, "MB"), (1000, "kB")] {
        if n >= unit {
            let _ = write!(line, "{}.{} {label}", n / unit, n % unit * 10 / unit);
            return line;
        }
    }
    let _ = write!(line, "{n} B");
    line
}

fn summary(action: &str, counts: Counts, rate: u64) -> Line {
    let mut line = Line::new();
    if counts.scanning {
        let _ = line.write_str(if counts.deleting {
            "Counting items..."
        } else {
            "Calculating size..."
        });
    } else if let Some(left) = counts
        .remaining()
        .map(|(items, bytes)| if counts.deleting { items } else { bytes })
        && rate > 0
        && left > 0
    {
        let scale = if counts.deleting { 1000 } else { 1 };
        let seconds = (u128::from(left) * scale).div_ceil(u128::from(rate));
        let (value, unit) = match seconds {
            0..=59 => (seconds, "second"),
            60..=3599 => (seconds.div_ceil(60), "minute"),
            _ => (seconds.div_ceil(3600), "hour"),
        };
        let plural = if value == 1 { "" } else { "s" };
        let _ = write!(line, "About {value} {unit}{plural} left");
    } else {
        let _ = write!(line, "{action}...");
    }
    line
}

#[derive(Default)]
struct Controls {
    size: (usize, usize),
    details: bool,
    focus: usize,
    pressed: Option<usize>,
    hide: bool,
    minimized: bool,
    cancel: bool,
    multiple: bool,
    next: bool,
    dirty: bool,
}

impl Controls {
    fn buttons(&self) -> [PixelRect; 3] {
        let (w, h) = self.size;
        let y = h.saturating_sub(40);
        [
            rect(14, y, 128, 26),
            rect(w.saturating_sub(103), y, 89, 26),
            if self.multiple {
                rect(151, y, 119, 26)
            } else {
                rect(0, 0, 0, 0)
            },
        ]
    }
    fn choose(&mut self, index: usize) {
        if index == 0 {
            self.details = !self.details;
        } else if index == 1 {
            self.cancel = true;
        } else if self.multiple {
            self.next = true;
        }
        self.dirty = true;
    }
}

impl WindowEvents for Controls {
    fn closed(&self) -> bool {
        false
    }
    fn event(&mut self, op: u64, a: u64, b: u64) -> Result<()> {
        match (op, a, b) {
            (WINDOW_VISIBILITY, state, _) => self.minimized = state == VISIBILITY_MINIMIZED,
            (WINDOW_CLOSE, _, _) | (WINDOW_KEY, 1, 1) => self.hide = true,
            (WINDOW_KEY, 15, 1) => {
                self.focus = (self.focus + 1) % if self.multiple { 3 } else { 2 };
                self.dirty = true;
            }
            (WINDOW_KEY, 28 | 57, 1) => self.choose(self.focus),
            (WINDOW_CONFIGURE, w, h)
                if w > 0 && h > 0 && w.checked_mul(h).is_some_and(|n| n <= 4 * 1024 * 1024) =>
            {
                self.size = (w as usize, h as usize);
                self.pressed = None;
                self.dirty = true;
            }
            (WINDOW_RESET, _, _) => self.pressed = None,
            (WINDOW_BUTTON, point, button) if button as u32 == u32::from(p::BTN_LEFT) => {
                let hit = file_ui::point(point).and_then(|(x, y)| {
                    self.buttons()
                        .iter()
                        .position(|&r| file_ui::contains(r, x, y))
                });
                if button >> 32 == 1 {
                    self.pressed = hit;
                    if let Some(i) = hit {
                        self.focus = i;
                        self.dirty = true;
                    }
                } else if let Some(i) = self.pressed.take()
                    && Some(i) == hit
                {
                    self.choose(i);
                }
            }
            _ => {}
        }
        Ok(())
    }
}

struct Display {
    client: Client<Controls>,
    expanded: bool,
    title: Line,
    next: u64,
    frame: Option<Frame>,
}

#[derive(Clone)]
struct Info {
    id: u64,
    control: Control,
    action: &'static str,
    visible_at: u64,
    queued: bool,
    sample: (u64, u64),
    report: Snapshot,
    // Bytes/s for transfers, thousandths of an item/s for deletion.
    rate: u64,
    now: u64,
}

impl Info {
    fn refresh(&mut self, now: u64) {
        self.now = now;
        self.report = self.control.meter.snapshot();
        if self.report.verifying {
            self.action = "Verifying";
        }
        let counts = self.report.counts;
        let units = if counts.deleting {
            counts.items
        } else {
            counts.bytes
        };
        let (since, base) = self.sample;
        let elapsed = now.saturating_sub(since);
        self.rate = if !counts.scanning && elapsed >= SECOND {
            let scale = if counts.deleting { 1000 } else { 1 };
            (units.saturating_sub(base) as u128 * scale * SECOND as u128 / elapsed as u128)
                .min(u64::MAX as u128) as u64
        } else {
            0
        };
    }

    fn draw(&self, controls: &Controls, paint: &mut Paint<'_>) -> Result<()> {
        let counts = self.report.counts;
        let (w, h) = controls.size;
        let width = w.saturating_sub(32);
        paint.pixels.fill(FACE);
        let summary = summary(self.action, counts, self.rate);
        paint.text(rect(16, 10, width, 24), summary.text(), INK)?;
        paint.panel(rect(15, 42, width + 2, 17), INSET);
        let (offset, filled) = if let Some(percent) = counts.percent() {
            (0, width * percent as usize / 100)
        } else {
            let phase = (self.now / 50_000_000 % 40) as usize;
            let block = width / 5;
            ((width - block) * phase.abs_diff(20) / 20, block)
        };
        paint.fill(rect(16 + offset, 43, filled, 15), 0x399676);
        if controls.details && h >= EXPANDED - 10 {
            let name = &self.report.name[..self.report.len];
            paint.chars(
                rect(16, 65, width, 22),
                self.action
                    .chars()
                    .chain(" ".chars())
                    .chain(path_chars(name, true)),
                INK,
            )?;
            let mut line = Line::new();
            if let Some((items, left)) = counts.remaining() {
                let noun = if items == 1 { "item" } else { "items" };
                let _ = write!(line, "{items} {noun} remaining");
                if left > 0 {
                    let _ = write!(line, " ({})", amount(left).text());
                }
            } else if !counts.scanning {
                let noun = if counts.items == 1 { "item" } else { "items" };
                let _ = write!(line, "{} {noun} complete", counts.items);
            }
            paint.text(rect(16, 89, width, 22), line.text(), MUTED)?;
            if counts.deleting && self.rate > 0 {
                let mut line = Line::new();
                let tenths = self.rate.div_ceil(100);
                match tenths {
                    10 => {
                        let _ = line.write_str("1 item/s");
                    }
                    n if n % 10 == 0 => {
                        let _ = write!(line, "{} items/s", n / 10);
                    }
                    n => {
                        let _ = write!(line, "{}.{} items/s", n / 10, n % 10);
                    }
                }
                paint.text(rect(16, 113, width, 22), line.text(), MUTED)?;
            } else if counts.bytes > 0 {
                let mut line = amount(counts.bytes);
                let _ = line.write_str(" processed");
                if self.rate > 0 {
                    let _ = write!(line, "    at {}/s", amount(self.rate).text());
                }
                paint.text(rect(16, 113, width, 22), line.text(), MUTED)?;
            }
        }
        let [details, cancel, next] = controls.buttons();
        if controls.multiple {
            paint.action(next, "Next job", false, controls.focus == 2, true)?;
        }
        paint.action(
            details,
            if controls.details {
                "Fewer Details"
            } else {
                "More Details"
            },
            false,
            controls.focus == 0,
            true,
        )?;
        paint.action(
            cancel,
            "Cancel",
            false,
            controls.focus == 1,
            !controls.cancel,
        )
    }
}

impl Display {
    fn open(session: u64, icon: &[u8]) -> Result<Self> {
        let client = Client::connect_fitted(session, Controls::default())?;
        client.open_configured(b"File Operations", icon, (420, COMPACT))?;
        Ok(Self {
            client,
            expanded: false,
            title: Line::new(),
            next: 0,
            frame: None,
        })
    }

    fn events(&self) -> Result<()> {
        let client = &self.client;
        for _ in 0..32 {
            if !client.poll_event()? {
                break;
            }
        }
        let hide = core::mem::take(&mut client.state.borrow_mut().hide);
        if hide {
            client.state.borrow_mut().minimized = true;
            client.request(WINDOW_MINIMIZE, 0, 0)?;
        }
        Ok(())
    }

    fn update(
        &mut self,
        info: &Info,
        position: usize,
        count: usize,
        font: &mut Font,
    ) -> Result<()> {
        let client = &self.client;
        let details = client.state.borrow().details;
        if details != self.expanded {
            self.expanded = details;
            client.request(
                WINDOW_PREFER_HEIGHT,
                if details { EXPANDED } else { COMPACT } as u64,
                0,
            )?;
        }
        if info.now < self.next && !client.state.borrow().dirty {
            return Ok(());
        }
        self.next = info.now.saturating_add(200_000_000);
        client.keepalive(info.now)?;
        let mut title = Line::new();
        if let Some(percent) = info.report.counts.percent() {
            let _ = write!(title, "{percent}% - ");
        }
        let _ = write!(title, "{}", info.action);
        if count > 1 {
            let _ = write!(title, " ({position}/{count})");
        }
        if title.text() != self.title.text() {
            client.set_title(title.text().as_bytes())?;
            self.title = title;
        }
        let size = client.state.borrow().size;
        let serial = client.configure_serial();
        if self.frame.as_ref().is_none_or(|f| !f.matches(size, serial)) {
            self.frame = Some(Frame::new(size, serial)?);
        }
        let frame = self.frame.as_mut().unwrap();
        {
            let mut state = client.state.borrow_mut();
            state.dirty = false;
            info.draw(&state, &mut frame.paint(font))?;
        }
        match frame.publish(client) {
            Ok(()) => Ok(()),
            Err(_) if serial != client.configure_serial() => Ok(()),
            Err(err) => Err(err.errno()),
        }
    }
}

/// A browser publishes every independent batch on one channel. Only the
/// browser changes membership. The application thread can set cancel by ID.
pub(crate) struct Channel(Slot<Buffer<Info>>);
impl Channel {
    pub fn new() -> Self {
        Self(Slot::new(Buffer::new()))
    }
    fn reports(&self, now: u64) -> impl Iterator<Item = Info> + Clone + '_ {
        (0..self.0.access(|rows| rows.len()))
            .filter_map(move |index| self.0.access(|rows| rows.get(index).cloned()))
            // The browser can be inside a modal loop for the entire job.
            // A completed source with a pending queue still needs Cancel.
            .filter(move |i| {
                now >= i.visible_at
                    && !(i.now < i.visible_at && i.control.asking())
                    && (!i.control.finished.load(Ordering::Acquire)
                        || (i.queued && !i.control.cancelled()))
            })
            .map(move |mut info| {
                info.refresh(now);
                info
            })
    }
    fn cancel(&self, id: u64) {
        let control = self
            .0
            .access(|rows| rows.iter().find(|i| i.id == id).map(|i| i.control.clone()));
        // Terminating a decoder or waking a conflict must happen outside the lock.
        if let Some(control) = control {
            control.cancel();
        }
    }
    pub fn waiting(&self, id: u64) -> bool {
        self.0
            .access(|rows| !rows.iter().any(|i| i.id == id && i.control.cancelled()))
    }
    fn publish(&self, info: Info) {
        let expand = self.0.access(|rows| {
            if let Some(row) = rows.iter_mut().find(|i| i.id == info.id) {
                *row = info.clone();
                return None;
            }
            if rows.len() == rows.capacity() {
                return Some(rows.len() + 1);
            }
            rows.push(info.clone());
            None
        });
        if let Some(size) = expand {
            // Allocate outside the snapshot lock. A failed allocation only
            // delays presentation, never the underlying operation.
            let mut next = Buffer::new();
            if next.reserve(size).is_ok() {
                self.0.access(|rows| {
                    for row in rows.iter() {
                        next.push(row.clone());
                    }
                    next.push(info);
                    core::mem::swap(rows, &mut next);
                });
            }
        }
    }
}
#[derive(Default)]
pub(crate) struct Monitor {
    control: Option<Control>,
    started: Option<u64>,
    sample: Option<(u64, u64)>,
    pub(crate) id: u64,
}
impl Monitor {
    fn control(&mut self) -> Result<&Control> {
        if self.control.is_none() {
            self.control = Some(Control::new()?);
        }
        Ok(self.control.as_ref().unwrap())
    }
    pub fn start<T: Request>(&mut self, task: T, wake: u64) -> Result<Job<T>> {
        Job::managed(task, wake, self.control()?)
    }
    pub fn cancelled(&self) -> bool {
        self.control.as_ref().is_some_and(|c| c.cancelled())
    }
    pub fn finish(&mut self, channel: &Channel) {
        channel.0.access(|rows| {
            if let Some(index) = rows.iter().position(|i| i.id == self.id) {
                rows.swap_remove(index);
            }
        });
        *self = Self::default();
    }
    pub fn resume(&mut self, paused: u64) {
        if let Some(start) = &mut self.started {
            *start = start.saturating_add(paused);
        }
        self.sample = None;
    }

    pub fn update(
        &mut self,
        channel: &Channel,
        action: &'static str,
        now: u64,
        queued: bool,
    ) -> bool {
        let control = self.control.as_ref().unwrap();
        if control.cancelled() {
            return false;
        }
        let report = control.meter.snapshot();
        static NEXT: core::sync::atomic::AtomicU64 = core::sync::atomic::AtomicU64::new(1);
        if self.started.is_none() {
            self.id = NEXT.fetch_add(1, Ordering::Relaxed);
        }
        let start = *self.started.get_or_insert(now);
        let counts = report.counts;
        let units = if counts.deleting {
            counts.items
        } else {
            counts.bytes
        };
        if counts.scanning || self.sample.is_some_and(|(_, n)| n > units) {
            self.sample = None;
        }
        let sample = *self.sample.get_or_insert((now, units));
        channel.publish(Info {
            id: self.id,
            action,
            visible_at: start.saturating_add(2 * SECOND),
            queued,
            sample,
            report,
            rate: 0,
            now,
            control: control.clone(),
        });
        true
    }
}

#[derive(Default)]
pub(crate) struct ProgressWindow {
    display: Option<Display>,
    selected: u64,
    count: usize,
    retry: u64,
    resume_details: bool,
}

impl ProgressWindow {
    pub fn step<'a>(
        &mut self,
        session: u64,
        icon: &[u8],
        font: &mut Font,
        channels: impl Iterator<Item = &'a Channel> + Clone,
    ) {
        let now = p::monotonic_time();
        if now < self.retry {
            return;
        }
        let active = channels.flat_map(|c| c.reports(now).map(move |i| (c, i)));
        let count = active.clone().count();
        if count == 0 {
            *self = Self::default();
            return;
        }
        let result = (|| -> Result<()> {
            if let Some(display) = &self.display {
                display.events()?;
            }
            // The browser owns the prompt. Its modal can otherwise be
            // obscured by this independent top-level progress window.
            // Keep a user-minimized window on the taskbar throughout.
            if active.clone().all(|(_, info)| info.control.asking()) {
                let Some(display) = &self.display else {
                    return Ok(());
                };
                let controls = display.client.state.borrow();
                if !controls.minimized && !controls.cancel {
                    self.resume_details = controls.details;
                    drop(controls);
                    self.display = None;
                    return Ok(());
                }
            }
            if self.display.is_none() {
                let display = Display::open(session, icon)?;
                display.client.state.borrow_mut().details = self.resume_details;
                self.display = Some(display);
            }
            let display = self.display.as_mut().unwrap();
            let mut controls = display.client.state.borrow_mut();
            let mut index = active
                .clone()
                .position(|(_, i)| i.id == self.selected)
                .unwrap_or(0);
            if core::mem::take(&mut controls.next) {
                index = (index + 1) % count;
            }
            // The producer may finish between enumeration and lookup.
            let Some((_, info)) = active.clone().nth(index) else {
                return Ok(());
            };
            if controls.cancel
                && let Some((channel, _)) = active.clone().find(|(_, i)| i.id == self.selected)
            {
                channel.cancel(self.selected);
            }
            if info.id != self.selected || count != self.count {
                controls.multiple = count > 1;
                controls.dirty = true;
                controls.pressed = None;
                controls.focus = 0;
                controls.cancel = info.control.cancelled();
                self.selected = info.id;
                self.count = count;
            }
            drop(controls);
            display.update(&info, index + 1, count, font)
        })();
        if result.is_err() {
            self.display = None;
            self.retry = now.saturating_add(SECOND);
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrent_queues_cancel_only_the_selected_generation() {
        let first = Channel::new();

        let mut copy = Monitor::default();
        let mut delete = Monitor::default();
        copy.control().unwrap();
        delete.control().unwrap();
        for now in [0, SECOND] {
            assert!(copy.update(&first, "Copying", now, false));
            assert!(delete.update(&first, "Deleting", now, false));
            assert_eq!(first.reports(now).count(), 0);
        }
        assert!(copy.update(&first, "Copying", 2 * SECOND, false));
        assert!(delete.update(&first, "Deleting", 2 * SECOND, false));
        assert_eq!(first.reports(2 * SECOND).count(), 2);
        let selected = copy.id;
        first.cancel(selected);
        assert!(first.waiting(delete.id));
        assert!(!first.waiting(copy.id));
        assert!(copy.cancelled());
        assert!(!delete.cancelled());
        copy.finish(&first);
        copy.control().unwrap();
        assert_eq!(first.reports(2 * SECOND).count(), 1);
        assert!(copy.update(&first, "Moving", 3 * SECOND, false));
        assert!(copy.update(&first, "Moving", 5 * SECOND, false));
        first.cancel(selected);
        assert!(first.waiting(copy.id));
    }

    #[test]
    fn cancel_between_sources_prevents_dispatch_without_a_browser_tick() {
        let channel = Channel::new();
        let mut monitor = Monitor::default();
        let worker = monitor.control().unwrap().clone();
        monitor.update(&channel, "Copying", 0, false);
        monitor.update(&channel, "Copying", 2 * SECOND, true);
        worker.meter.wrote(128);
        assert_eq!(
            channel
                .reports(2 * SECOND)
                .next()
                .unwrap()
                .report
                .counts
                .bytes,
            128
        );
        worker.finished.store(true, Ordering::Release);
        assert_eq!(channel.reports(3 * SECOND).count(), 1);
        channel.cancel(monitor.id);
        assert!(worker.cancelled());
        assert_eq!(channel.reports(2 * SECOND).count(), 0);
        let next = crate::fileops::work::Operation::Delete(Buffer::new());
        assert!(matches!(monitor.start(next, 0), Err(-125)));
    }

    #[test]
    fn host_shows_and_retires_a_job_without_browser_ticks() {
        let channel = Channel::new();
        let mut monitor = Monitor::default();
        let worker = monitor.control().unwrap().clone();
        monitor.update(&channel, "Copying", SECOND, false);
        worker.meter.wrote(2048);
        assert_eq!(channel.reports(2 * SECOND).count(), 0);
        assert_eq!(channel.reports(3 * SECOND).next().unwrap().rate, 1024);
        worker.finished.store(true, Ordering::Release);
        assert_eq!(channel.reports(4 * SECOND).count(), 0);
    }

    #[test]
    fn deletion_tracks_entries_without_reporting_a_byte_rate() {
        let channel = Channel::new();
        let mut monitor = Monitor::default();
        let meter = &monitor.control().unwrap().meter;
        meter.count_deletion(
            core::iter::empty(),
            &core::sync::atomic::AtomicBool::new(false),
        );
        meter.set_total(Some((120, 0)));
        monitor.update(&channel, "Deleting", 0, false);
        for _ in 0..40 {
            monitor.control().unwrap().meter.complete(0);
        }
        monitor.update(&channel, "Deleting", 2 * SECOND, false);
        let info = channel.reports(2 * SECOND).next().unwrap();
        assert_eq!(info.rate, 20_000);
        assert_eq!(
            summary(info.action, info.report.counts, 1600).text(),
            "About 50 seconds left"
        );
        assert_eq!(
            summary(info.action, info.report.counts, 500).text(),
            "About 3 minutes left"
        );
        assert_eq!(info.report.counts.percent(), Some(33));
        assert_eq!(info.report.counts.remaining(), Some((80, 0)));
        assert_eq!(
            summary(info.action, info.report.counts, info.rate).text(),
            "About 4 seconds left"
        );
    }

    #[test]
    fn skipped_bytes_are_retired_without_inflating_speed() {
        let meter = Meter::new();
        meter.set_total(Some((3, 8_000_000_000)));
        meter.complete(2_000_000_000);
        meter.current(b"/documents/FOO.BAR");
        meter.wrote(3_000_000_000);
        let snapshot = meter.snapshot();
        assert_eq!(&snapshot.name[..snapshot.len], b"FOO.BAR");
        assert_eq!(snapshot.counts.remaining(), Some((2, 3_000_000_000)));
        assert_eq!(snapshot.counts.percent(), Some(50));
        assert_eq!(amount(snapshot.counts.bytes).text(), "3.0 GB");
        assert_eq!(
            summary("Copying", snapshot.counts, 100_000_000).text(),
            "About 30 seconds left"
        );
        assert_eq!(summary("Copying", snapshot.counts, 0).text(), "Copying...");
        meter.wrote(3_000_000_001);
        assert_eq!(meter.snapshot().counts.percent(), None);
    }

    #[test]
    fn queue_preserves_totals_before_the_next_worker_runs() {
        let first = Meter::new();
        first.set_total(Some((2, 100)));
        first.wrote(60);
        first.complete(0);
        let next = Meter::new();
        next.begin(b"/second", &Plan::Continue(first.snapshot().counts));
        assert_eq!(next.snapshot().counts.percent(), Some(60));
        assert_eq!(next.snapshot().counts.remaining(), Some((1, 40)));
    }

    #[test]
    fn empty_items_and_unmeasured_operations_do_not_divide_by_zero() {
        let meter = Meter::new();
        assert_eq!(meter.snapshot().counts.percent(), None);
        meter.set_total(Some((4, 0)));
        meter.complete(0);
        assert_eq!(meter.snapshot().counts.percent(), Some(25));
        meter.set_total(Some((0, 0)));
        assert_eq!(meter.snapshot().counts.remaining(), None);
    }

    #[test]
    fn close_hides_and_only_explicit_cancel_stops_work() {
        let mut ui = Controls::default();
        ui.event(WINDOW_CONFIGURE, 420, 114).unwrap();
        ui.event(WINDOW_KEY, 28, 1).unwrap();
        assert!(ui.details);
        ui.event(WINDOW_CLOSE, 0, 0).unwrap();
        assert!(ui.hide && !ui.cancel && !ui.closed());
        ui.event(WINDOW_KEY, 15, 1).unwrap();
        ui.event(WINDOW_KEY, 57, 1).unwrap();
        assert!(ui.cancel);
    }

    #[test]
    fn dragging_off_cancel_does_not_stop_work() {
        let mut ui = Controls::default();
        ui.event(WINDOW_CONFIGURE, 420, 114).unwrap();
        let point = (85 << 32) | 340;
        let left = u64::from(p::BTN_LEFT);
        ui.event(WINDOW_BUTTON, point, left | (1 << 32)).unwrap();
        ui.event(WINDOW_BUTTON, 0, left).unwrap();
        assert!(!ui.cancel);
        ui.event(WINDOW_BUTTON, point, left | (1 << 32)).unwrap();
        ui.event(WINDOW_BUTTON, point, left).unwrap();
        assert!(ui.cancel);
    }
}
