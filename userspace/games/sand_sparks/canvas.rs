//! Retained canvas. Each bit covers eight adjacent cells of one grid row.
//! The same spans drive drawing and repair of an older shared spare.
#[path = "effects.rs"]
mod effects;
use super::world::{HEIGHT, Kind, WIDTH, World};

#[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
pub(super) struct Rect {
    pub x: usize,
    pub y: usize,
    pub w: usize,
    pub h: usize,
}

const GROUP: usize = 8;
const GROUPS: usize = WIDTH.div_ceil(GROUP);
const ALL: u32 = (1 << GROUPS) - 1;

#[derive(Clone, Copy)]
pub(super) struct Changes([u32; HEIGHT]);

impl Changes {
    pub const FULL: Self = Self([ALL; HEIGHT]);
    pub const EMPTY: Self = Self([0; HEIGHT]);

    pub fn merge(&mut self, other: &Self) {
        for (row, &more) in self.0.iter_mut().zip(&other.0) {
            *row |= more;
        }
    }

    fn brush(&mut self, (x, y, radius): (usize, usize, usize)) {
        let left = x.saturating_sub(radius) / GROUP;
        let right = (x + radius).min(WIDTH - 1) / GROUP;
        for row in &mut self.0[y.saturating_sub(radius)..=(y + radius).min(HEIGHT - 1)] {
            *row |= (2 << right) - (1 << left);
        }
    }

    // Use the inverse of the painter's floor(pixel * cells / size) mapping.
    // At small scales some cells have no corresponding pixels.
    fn spans(&self, canvas: Rect, mut visit: impl FnMut(usize, usize, usize, Rect)) {
        for (y, &row) in self.0.iter().enumerate() {
            let mut bits = row;
            while bits != 0 {
                let first = bits.trailing_zeros() as usize;
                let end = first + (bits >> first).trailing_ones() as usize;
                bits &= !((1 << end) - 1);
                let from = first * GROUP;
                let to = (end * GROUP).min(WIDTH);
                let left = (from * canvas.w).div_ceil(WIDTH);
                let right = (to * canvas.w).div_ceil(WIDTH);
                let top = (y * canvas.h).div_ceil(HEIGHT);
                let bottom = ((y + 1) * canvas.h).div_ceil(HEIGHT);
                if left < right && top < bottom {
                    visit(
                        y,
                        from,
                        to,
                        Rect {
                            x: canvas.x + left,
                            y: canvas.y + top,
                            w: right - left,
                            h: bottom - top,
                        },
                    );
                }
            }
        }
    }

    pub fn copy(&self, canvas: Rect, width: usize, src: &[u32], dst: &mut [u32]) {
        self.spans(canvas, |_, _, _, r| {
            for y in r.y..r.y + r.h {
                let i = y * width + r.x;
                dst[i..i + r.w].copy_from_slice(&src[i..i + r.w]);
            }
        });
    }

    pub fn bounds(&self, canvas: Rect) -> Option<Rect> {
        let mut left = usize::MAX;
        let mut top = usize::MAX;
        let mut right = 0;
        let mut bottom = 0;
        self.spans(canvas, |_, _, _, r| {
            left = left.min(r.x);
            top = top.min(r.y);
            right = right.max(r.x + r.w);
            bottom = r.y + r.h;
        });
        (left < right).then(|| Rect {
            x: left,
            y: top,
            w: right - left,
            h: bottom - top,
        })
    }
}

// The top byte holds open water edges. Cache appearance instead of just
// material so lighting, neighbors, growth and transient sprites invalidate
// the correct cells even after skipping simulation frames.
pub(super) struct Field {
    colors: [[u32; WIDTH]; HEIGHT],
    brush: Option<(usize, usize, usize)>,
}

impl Field {
    pub const fn new() -> Self {
        Self {
            colors: [[0; WIDTH]; HEIGHT],
            brush: None,
        }
    }

    fn update(&mut self, world: &World, brush: Option<(usize, usize, usize)>) -> Changes {
        let mut changes = Changes::EMPTY;
        for (y, row) in self.colors.iter_mut().enumerate() {
            for (x, old) in row.iter_mut().enumerate() {
                let [l, r, u, d] = world.water_edges(x, y);
                let color = world.color(x, y)
                    | (l as u32) << 24
                    | (r as u32) << 25
                    | (u as u32) << 26
                    | (d as u32) << 27;
                if *old != color {
                    *old = color;
                    changes.0[y] |= 1 << (x / GROUP);
                }
            }
        }
        for (x, y, kind, age) in world.animations() {
            effects::draw(kind, age, x, y, |x, y, color| {
                if (0..WIDTH as isize).contains(&x) && (0..HEIGHT as isize).contains(&y) {
                    self.colors[y as usize][x as usize] = color;
                    changes.0[y as usize] |= 1 << (x as usize / GROUP);
                }
            });
        }
        if self.brush != brush {
            for area in [self.brush, brush].into_iter().flatten() {
                changes.brush(area);
            }
            self.brush = brush;
        }
        changes
    }

    pub fn paint(
        &mut self,
        pixels: &mut [u32],
        width: usize,
        canvas: Rect,
        world: &World,
        brush: Option<(usize, usize, usize)>,
        full: bool,
    ) -> Changes {
        let mut changes = self.update(world, brush);
        if full {
            changes = Changes::FULL;
        }
        changes.spans(canvas, |y, from, to, r| {
            let colors = &self.colors[y];
            let mut vertical = false;
            for dy in 0..r.h {
                let start = (r.y + dy) * width + r.x;
                if dy != 0 && !vertical {
                    pixels.copy_within(start - width..start - width + r.w, start);
                    continue;
                }
                let row = &mut pixels[start..start + r.w];
                if canvas.w < WIDTH {
                    for (dx, pixel) in row.iter_mut().enumerate() {
                        *pixel = colors[(r.x - canvas.x + dx) * WIDTH / canvas.w] & 0xffffff;
                    }
                    continue;
                }
                let mut left = 0;
                for (x, &packed) in colors.iter().enumerate().take(to).skip(from) {
                    let right = ((x + 1) * canvas.w).div_ceil(WIDTH) - (r.x - canvas.x);
                    let span = &mut row[left..right];
                    left = right;
                    let edges = packed >> 24;
                    let color = packed & 0xffffff;
                    if edges == 0 {
                        span.fill(color);
                        continue;
                    }
                    vertical |= edges & 12 != 0;
                    let v = opacity(dy, r.h, edges >> 2);
                    let last = span.len();
                    for (dx, pixel) in span.iter_mut().enumerate() {
                        let h = opacity(dx, last, edges);
                        *pixel = blend(World::sky(y), color, (h * v / 256).max(88));
                    }
                }
            }
        });
        changes
    }
}

fn opacity(at: usize, len: usize, edges: u32) -> u32 {
    let a = if edges & 1 != 0 {
        water_opacity(at)
    } else {
        256
    };
    if edges & 2 != 0 {
        a.min(water_opacity(len - 1 - at))
    } else {
        a
    }
}

fn water_opacity(distance: usize) -> u32 {
    [112, 216].get(distance).copied().unwrap_or(256)
}

fn blend(background: u32, color: u32, opacity: u32) -> u32 {
    let inverse = 256 - opacity;
    let red_blue = ((background & 0x00ff00ff) * inverse + (color & 0x00ff00ff) * opacity) >> 8;
    let green = ((background & 0x0000ff00) * inverse + (color & 0x0000ff00) * opacity) >> 8;
    (red_blue & 0x00ff00ff) | (green & 0x0000ff00)
}

/// Damage in the retained image since the last successful publication.
/// None means the entire window, including its controls, must be replaced.
#[derive(Default)]
pub(super) struct Publication {
    pending: Option<Changes>,
    latest: Option<u64>,
    previous: Option<u64>,
    last_change: Option<Changes>,
    blocked_since: Option<u64>,
}

impl Publication {
    pub fn add(&mut self, changes: Option<Changes>) {
        match changes {
            None => self.pending = None,
            Some(more) => {
                if let Some(pending) = &mut self.pending {
                    pending.merge(&more)
                }
            }
        }
    }

    pub fn pending(&self) -> Option<Changes> {
        self.pending
    }

    pub fn repair(&self, starting: Option<u64>) -> Option<Changes> {
        let starting = starting?;
        let mut repair = self.pending?;
        if self.latest != Some(starting) {
            if self.previous != Some(starting) {
                return None;
            }
            repair.merge(&self.last_change?);
        }
        Some(repair)
    }

    pub fn published(&mut self, revision: u64) {
        self.previous = self.latest;
        self.latest = Some(revision);
        self.last_change = self.pending.take();
        self.pending = Some(Changes::EMPTY);
        self.blocked_since = None;
    }

    /// Coalesce under short reader pins. Bound the delay if both spares
    /// remain held, then use a copied frame to make forward progress.
    pub fn defer(&mut self, now: u64) -> bool {
        now.saturating_sub(*self.blocked_since.get_or_insert(now)) < 100_000_000
    }
}
