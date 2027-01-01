use crate::{
    TITLE,
    buffer::Buffer,
    desktop::*,
    desktop_client::{Client, UploadError, Watchdog, WindowEvents},
    model::{SECOND, Sample, Status},
    system_report::Text,
    ui_font,
};
use core::fmt::Write;
use gultall_syscall as p;
use gultall_text::{Font, Surface};

const ROW: usize = 23;
const MAX_PIXELS: usize = 4 * 1024 * 1024;
type Placement = ((usize, usize), usize);
struct Window {
    size: (usize, usize),
    scroll: usize,
    dirty: bool,
    closed: bool,
}

impl WindowEvents for Window {
    fn closed(&self) -> bool {
        self.closed
    }
    fn event(&mut self, op: u64, a: u64, b: u64) -> Result<()> {
        match op {
            WINDOW_CLOSE => self.closed = true,
            WINDOW_CONFIGURE
                if a > 0 && b > 0 && a.checked_mul(b).is_some_and(|n| n <= MAX_PIXELS as u64) =>
            {
                self.size = (a as usize, b as usize)
            }
            WINDOW_WHEEL if b as u32 == u32::from(p::REL_WHEEL) => {
                self.scroll = self
                    .scroll
                    .saturating_add_signed(-((b >> 32) as i32 as isize) * 3)
            }
            WINDOW_KEY if b == 1 || b == 2 => match a {
                1 => self.closed = true,
                103 => self.scroll = self.scroll.saturating_sub(1),
                108 => self.scroll = self.scroll.saturating_add(1),
                _ => return Ok(()),
            },
            _ => return Ok(()),
        }
        self.dirty = true;
        Ok(())
    }
}

pub struct Details {
    client: Client<Window>,
    // Retire the client before its reply watchdog. Both exist only while open.
    watchdog: Watchdog,
    font: Font,
    pixels: Buffer<u32>,
    heartbeat: u64,
}
impl Details {
    pub fn open(directory: u64, startup: &p::Startup, previous: Option<Placement>) -> Result<Self> {
        let (size, scroll) = previous.unwrap_or(((530, 250), 0));
        let watchdog = Watchdog::start()?;
        let client = Client::connect_configured(
            directory,
            Window {
                size,
                scroll,
                dirty: true,
                closed: false,
            },
        )?;
        // SAFETY: startup and its environment remain resident until the UI thread exits.
        let font = unsafe { ui_font::from_startup(startup, 2 * 1024 * 1024, 256 * 1024) }?;
        client.open_configured(TITLE, &[], size)?;
        Ok(Self {
            client,
            watchdog,
            font,
            pixels: Buffer::new(),
            heartbeat: 0,
        })
    }

    pub fn placement(&self) -> Placement {
        let window = self.client.state.borrow();
        (window.size, window.scroll)
    }

    pub fn update(&mut self, sample: Option<&Sample>, changed: bool) -> Result<bool> {
        self.watchdog.check()?;
        for _ in 0..32 {
            if self.client.state.borrow().closed {
                return Ok(false);
            }
            if !self.client.poll_event()? {
                break;
            }
        }
        let now = p::monotonic_time();
        if now >= self.heartbeat {
            self.client.keepalive(now)?;
            self.heartbeat = now.saturating_add(SECOND);
        }
        let mut view = self.client.state.borrow_mut();
        if view.closed {
            return Ok(false);
        }
        if !core::mem::take(&mut view.dirty) && !changed {
            return Ok(true);
        }
        let (w, h) = view.size;
        let count = w.checked_mul(h).filter(|n| *n <= MAX_PIXELS).ok_or(-75)?;
        if self.pixels.len() != count {
            self.pixels.clear();
            self.pixels.reserve(count)?;
            for _ in 0..count {
                self.pixels.push(0);
            }
        }
        self.pixels.fill(0x151e2b);
        let mut surface = Surface::new(&mut self.pixels, w, h, w)?;
        draw(&mut surface, &mut self.font, &mut view, sample)?;
        drop(view);
        match self.client.publish_image(w, h, |i| self.pixels[i]) {
            Ok(()) => {}
            Err(UploadError::Rejected(STALE_CONFIGURE)) => {
                self.client.state.borrow_mut().dirty = true
            }
            Err(e) => return Err(e.errno()),
        }
        Ok(true)
    }
}

const INK: u32 = 0xeaf2ff;
const MUTED: u32 = 0xadbed6;
const ACCENT: u32 = 0x70dff3;
fn draw(
    surface: &mut Surface<'_>,
    font: &mut Font,
    view: &mut Window,
    sample: Option<&Sample>,
) -> Result<()> {
    let Some(sample) = sample else {
        surface.draw_line(font, 18, (18, 32), "Network information unavailable", MUTED)?;
        return Ok(());
    };
    if sample.nics.is_empty() {
        surface.draw_line(font, 18, (18, 32), "No network interfaces", MUTED)?;
        return Ok(());
    }
    let active = sample
        .nics
        .iter()
        .filter(|n| n.status == Status::Active)
        .count();
    let rows = 1 + sample
        .nics
        .iter()
        .map(|n| 6 + n.addresses.len())
        .sum::<usize>();
    view.scroll = view
        .scroll
        .min(rows.saturating_sub((view.size.1.saturating_sub(12) / ROW).max(1)));
    let mut y = 26 - (view.scroll * ROW) as i64;
    let mut line = |color, px, args: core::fmt::Arguments<'_>| -> Result<()> {
        if y >= 0 && y <= view.size.1 as i64 + ROW as i64 {
            let mut text = Text::<180>::new();
            text.write_fmt(args).map_err(|_| -75)?;
            surface.draw_line(font, px, (18, y), text.as_str(), color)?;
        }
        y += ROW as i64;
        Ok(())
    };
    line(
        INK,
        18,
        format_args!("Active interfaces   {active} / {}", sample.nics.len()),
    )?;
    for nic in sample.nics.iter() {
        let c = nic.counters;
        let label = match nic.status {
            Status::Active => "Active",
            Status::Local => "Link-local only",
            Status::Configuring => "Configuring",
            Status::Unavailable => "Unavailable",
            Status::Disconnected => "Disconnected",
        };
        line(
            ACCENT,
            16,
            format_args!("Interface {}     {}     {label}", c.id, nic.mac.as_str()),
        )?;
        let mut addr = Text::<16>::new();
        if let Some(ip) = nic.address4 {
            let _ = write!(addr, "{ip}");
        }
        line(
            INK,
            15,
            format_args!("IPv4     {}     {}", nic.state4.as_str(), addr.as_str()),
        )?;
        line(INK, 15, format_args!("IPv6     {}", nic.state6.as_str()))?;
        for ip in nic.addresses.iter() {
            line(MUTED, 15, format_args!("               {ip}"))?;
        }
        for (label, rate, total) in [
            ("Download", nic.rates.map(|r| r.0), c.rx),
            ("Upload", nic.rates.map(|r| r.1), c.tx),
        ] {
            let mut text = Text::<32>::new();
            if let Some(value) = rate {
                let _ = write!(text, "{value} B/s");
            } else {
                let _ = text.write_str("unavailable");
            }
            line(
                INK,
                15,
                format_args!("{label}     {}     {total} bytes total", text.as_str()),
            )?;
        }
        line(INK, 15, format_args!(""))?;
    }
    Ok(())
}
