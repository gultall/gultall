//! A canvas borrows the current frame only while its paint callback runs.
//! Neither a buffer address nor the lifetime of that borrow crosses the ABI.
use super::*;
use core::sync::atomic::{AtomicPtr, AtomicU64};
use gultall_text::Surface;

pub(super) type Callback = extern "C" fn(Context, u64, u64, &Event) -> i64;

#[repr(C)]
#[derive(Default)]
pub(super) struct Event {
    kind: u32,
    width: u32,
    height: u32,
    focused: u32,
    code: u32,
    shift: u32,
    ctrl: u32,
    repeat: u32,
    x: i32,
    y: i32,
    paint: u64,
}

impl Form<'_> {
    fn send_canvas(&self, i: usize, mut event: Event) -> Result<()> {
        let r = self.bounds(i);
        event.width = r.width as u32;
        event.height = r.height as u32;
        event.focused = u32::from(self.focus == Some(i));
        let instance = self.instance.as_ref().ok_or(-22)?;
        let callback = instance.canvas.ok_or(-22)?;
        let rc = callback(self.context, instance.generation, instance.ids[i], &event);
        if rc == 0 { Ok(()) } else { Err(rc.min(-1)) }
    }

    pub(super) fn canvas_input(&mut self, op: u64, a: u64, b: u64) -> Result<bool> {
        let (shift, ctrl) = self.clipboard.shift_ctrl();
        let mut event = Event {
            shift: shift.into(),
            ctrl: ctrl.into(),
            ..Default::default()
        };
        let i = match op {
            WINDOW_KEY => {
                let Some(i) = self.focus else {
                    return Ok(false);
                };
                if self.controls[i].control.kind != CANVAS {
                    return Ok(false);
                }
                if self.controls[i].control.flags & 16 != 0 {
                    event.x = printable_with_locks(a, shift, self.locks)
                        .unwrap_or(0)
                        .into();
                } else if a == 15 && !ctrl {
                    return Ok(false);
                }
                event.kind = if b == 0 { 6 } else { 5 };
                event.code = a as u32;
                event.repeat = (b > 1).into();
                i
            }
            WINDOW_RESET | WINDOW_BUTTON_CANCEL | WINDOW_CONFIGURE => {
                if let Some(i) = self.capture.take() {
                    event.kind = 4;
                    self.send_canvas(i, event)?;
                }
                return Ok(false);
            }
            WINDOW_BUTTON | WINDOW_MOTION | WINDOW_WHEEL => {
                if self.pressed.is_some() {
                    return Ok(false);
                }
                let target = self.capture.or_else(|| {
                    let (x, y) = point(a)?;
                    (0..self.controls.len()).find(|&i| {
                        self.controls[i].control.kind != LABEL && contains(self.bounds(i), x, y)
                    })
                });
                let Some(i) = target else { return Ok(false) };
                if self.controls[i].control.kind != CANVAS {
                    return Ok(false);
                }
                let r = self.bounds(i);
                event.x = (a as i32).saturating_sub(r.x as i32);
                event.y = ((a >> 32) as i32).saturating_sub(r.y as i32);
                if op == WINDOW_WHEEL {
                    if self.controls[i].control.flags & 16 == 0
                        || b as u32 != u32::from(p::REL_WHEEL)
                    {
                        return Ok(false);
                    }
                    event.kind = 7;
                    event.code = (b >> 32) as u32;
                } else if op == WINDOW_MOTION {
                    event.kind = 3;
                } else {
                    event.code = b as u32;
                    if b >> 32 == 1 {
                        self.focus = Some(i);
                        self.capture = Some(i);
                        self.dirty = true;
                        event.kind = 1;
                    } else {
                        self.capture = None;
                        event.kind = 2;
                    }
                }
                i
            }
            _ => return Ok(false),
        };
        self.send_canvas(i, event)?;
        Ok(true)
    }

    pub(super) fn paint_canvas(&self, i: usize, paint: &mut Paint<'_>) -> Result<()> {
        // The session guard excludes nested paint. Never recycle a token.
        let id = NEXT
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |x| x.checked_add(1))
            .map_err(|_| -75)?;
        let mut target = Target {
            bounds: self.bounds(i),
            mono: &self.instance.as_ref().ok_or(-22)?.mono,
            paint,
        };
        TARGET.store((&raw mut target).cast(), Ordering::Relaxed);
        ACTIVE_PAINT.store(id, Ordering::Release);
        let result = self.send_canvas(
            i,
            Event {
                paint: id,
                ..Default::default()
            },
        );
        // Drain an in-flight draw before retiring the stack borrow, even if
        // a native caller violated the single UI thread contract.
        while ACTIVE_PAINT
            .compare_exchange(id, 0, Ordering::Acquire, Ordering::Relaxed)
            .is_err()
        {
            core::hint::spin_loop();
        }
        TARGET.store(core::ptr::null_mut(), Ordering::Relaxed);
        result
    }
}

static NEXT: AtomicU64 = AtomicU64::new(1);
static ACTIVE_PAINT: AtomicU64 = AtomicU64::new(0);
static TARGET: AtomicPtr<()> = AtomicPtr::new(core::ptr::null_mut());

struct Target<'a, 'b> {
    bounds: PixelRect,
    mono: &'a core::cell::RefCell<Option<gultall_text::Font>>,
    paint: &'a mut Paint<'b>,
}

#[repr(C)]
struct Draw {
    op: u32,
    rgb: u32,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    cx: i32,
    cy: i32,
    cw: i32,
    ch: i32,
    data: Span<u8>,
}

#[unsafe(no_mangle)]
unsafe extern "C" fn gultall_ui_v2_draw(id: u64, cmd: *const Draw) -> i64 {
    if id == 0
        || id == u64::MAX
        || ACTIVE_PAINT
            .compare_exchange(id, u64::MAX, Ordering::Acquire, Ordering::Relaxed)
            .is_err()
    {
        return -116;
    }
    // SAFETY: acquiring this exact generation grants exclusive access to
    // the published Target. Caller lends the command and data through return.
    let result = unsafe {
        let target = &mut *TARGET.load(Ordering::Relaxed).cast::<Target<'_, '_>>();
        cmd.as_ref().ok_or(-22).and_then(|c| target.draw(c))
    };
    ACTIVE_PAINT.store(id, Ordering::Release);
    result.unwrap_or_else(|e| e)
}

impl Target<'_, '_> {
    unsafe fn draw(&mut self, c: &Draw) -> Result<i64> {
        if c.op > 10
            || (matches!(c.op, 5 | 6 | 8 | 9) && !(8..=64).contains(&c.w))
            || c.rgb > 0xffffff
            || (c.op == 10
                && (c.rgb & 0xf0 != 0 || (c.rgb >= 256 && !(8..=64).contains(&(c.rgb >> 8)))))
            || c.cw < 0
            || c.ch < 0
            || (c.op != 1 && (c.w < 0 || c.h < 0))
        {
            return Err(-22);
        }
        // SAFETY: the command's data is borrowed for this draw.
        let bytes = unsafe { c.data.get()? };
        let text = if c.op >= 3 {
            core::str::from_utf8(bytes).map_err(|_| -22)?
        } else {
            ""
        };
        let (x, y, w, h) = (
            i64::from(c.x),
            i64::from(c.y),
            i64::from(c.w),
            i64::from(c.h),
        );
        if c.op == 2 && bytes.len() as u64 != w as u64 * h as u64 * 4 {
            return Err(-22);
        }
        let icon = if c.op == 7 {
            if h > 1 || !bytes.is_empty() {
                return Err(-22);
            }
            Some(
                crate::desktop::menu_icon::MenuIcon::standard(w.try_into().map_err(|_| -22)?)
                    .ok_or(-22)?,
            )
        } else {
            None
        };
        let p = &mut self.paint;
        let font = if c.op >= 5 { c.w as u32 } else { 15 };
        if matches!(c.op, 4 | 6) {
            return Ok((p.font.measure(font, text)? + 63) / 64);
        }
        // The font and glyph cache belong to this window. Load lazily so
        // ordinary toolkit clients pay nothing for a fixed-cell surface.
        let mut fixed;
        let mut cell = 0;
        let mut face = None;
        if matches!(c.op, 8 | 9) {
            if c.h != 0 || (c.op == 9 && !bytes.is_empty()) {
                return Err(-22);
            }
            fixed = self.mono.try_borrow_mut().map_err(|_| -16)?;
            if fixed.is_none() {
                *fixed = Some(ui_font::checked(
                    ui_font::SHIPPED_MONO,
                    2 * 1024 * 1024,
                    256 * 1024,
                )?);
            }
            let f = fixed.as_mut().ok_or(-22)?;
            cell = ((i64::from(f.advance(font, 'M')?) + 32) / 64).max(1);
            if c.op == 9 {
                return Ok(cell);
            }
            face = Some(f);
        }
        let b = self.bounds;
        let stride = p.size.0;
        let mut left = i64::from(c.cx.max(0));
        let mut top = i64::from(c.cy.max(0));
        let mut right =
            (b.width.min(stride.saturating_sub(b.x)) as i64).min(i64::from(c.cx) + i64::from(c.cw));
        let mut bottom = (b.height.min(p.size.1.saturating_sub(b.y)) as i64)
            .min(i64::from(c.cy) + i64::from(c.ch));
        if matches!(c.op, 0 | 2 | 10) {
            left = left.max(x);
            top = top.max(y);
            right = right.min(x + w);
            bottom = bottom.min(y + h);
        }
        if left >= right || top >= bottom {
            return Ok(0);
        }
        let index = |u: i64, v: i64| (b.y + v as usize) * stride + b.x + u as usize;
        let width = (right - left) as usize;
        let height = (bottom - top) as usize;
        if let Some(icon) = icon {
            crate::desktop::menu_icon::draw(icon, h == 1, |dx, dy, w, h, rgb| {
                let x = x + dx as i64;
                let y = y + dy as i64;
                let x0 = x.max(left);
                let y0 = y.max(top);
                let x1 = (x + w as i64).min(right);
                let y1 = (y + h as i64).min(bottom);
                if x1 > x0 && y1 > y0 {
                    p.fill(
                        rect(
                            b.x + x0 as usize,
                            b.y + y0 as usize,
                            (x1 - x0) as usize,
                            (y1 - y0) as usize,
                        ),
                        rgb,
                    );
                }
            });
            return Ok(0);
        }
        match c.op {
            0 => p.fill(
                rect(b.x + left as usize, b.y + top as usize, width, height),
                c.rgb,
            ),
            1 => {
                // Step only on the clipped major axis, even for extreme endpoints.
                let steep = (h - y).abs() > (w - x).abs();
                let (start, end, origin, delta, other, slope) = if steep {
                    (top, bottom, y, h - y, x, w - x)
                } else {
                    (left, right, x, w - x, y, h - y)
                };
                for major in
                    start.max(origin.min(origin + delta))..end.min(origin.max(origin + delta) + 1)
                {
                    let minor = if delta == 0 {
                        other
                    } else {
                        other
                            + ((major - origin).unsigned_abs() * slope.unsigned_abs()
                                / delta.unsigned_abs()) as i64
                                * slope.signum()
                    };
                    let (u, v) = if steep {
                        (minor, major)
                    } else {
                        (major, minor)
                    };
                    if (left..right).contains(&u) && (top..bottom).contains(&v) {
                        p.pixels[index(u, v)] = c.rgb;
                    }
                }
            }
            2 => {
                for v in top..bottom {
                    for u in left..right {
                        let offset = ((v - y) * w + u - x) as usize * 4;
                        let dst = &mut p.pixels[index(u, v)];
                        let a = u32::from(bytes[offset + 3]);
                        let channel = |i: usize, shift: u32| {
                            let fg = u32::from(bytes[offset + i]);
                            let bg = (*dst >> shift) & 255;
                            ((fg * a + bg * (255 - a) + 127) / 255) << shift
                        };
                        *dst = channel(0, 16) | channel(1, 8) | channel(2, 0);
                    }
                }
            }
            _ => {
                let mut surface =
                    Surface::new(&mut p.pixels[index(left, top)..], width, height, stride)?;
                if c.op == 10 {
                    let size = c.rgb >> 8;
                    ui_font::Button {
                        primary: c.rgb & 1 != 0,
                        focused: c.rgb & 2 != 0,
                        pressed: c.rgb & 4 != 0,
                        disabled: c.rgb & 8 != 0,
                    }
                    .draw_clipped(
                        &mut surface,
                        p.font,
                        (w as usize, h as usize),
                        rect((left - x) as usize, (top - y) as usize, width, height),
                        text,
                        if size == 0 { 15 } else { size },
                    )?;
                } else if let Some(face) = face {
                    // Use the same integer advance for every scalar, even
                    // when a missing glyph has a different natural width.
                    let mut pen = x;
                    for ch in text.chars() {
                        if pen >= right {
                            break;
                        }
                        if pen + cell > left {
                            surface.draw_glyph(pen - left, y - top, &face.glyph(font, ch)?, c.rgb);
                        }
                        pen += cell;
                    }
                } else {
                    surface.draw_line(p.font, font, (x - left, y - top), text, c.rgb)?;
                }
            }
        }
        Ok(0)
    }
}
