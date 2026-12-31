use super::{Buffer, basename, bytes, fs, model};
use crate::desktop::Result;
use core::{
    cell::UnsafeCell,
    sync::atomic::{AtomicBool, Ordering},
};
use gultall_syscall as p;
#[derive(Clone, Copy, Default)]
pub(crate) struct Counts {
    pub(crate) total: Option<(u64, u64)>,
    pub items: u64,
    pub bytes: u64,
    skipped: u64,
    pub(crate) skip_errors: bool,
    move_destination: Option<u64>,
    pub(crate) scanning: bool,
    pub(crate) deleting: bool,
}

impl Counts {
    fn exclude(&mut self, before: Self, items: u64, bytes: u64) {
        if let (Some((start_items, start_bytes)), Some(total)) = (before.total, &mut self.total) {
            total.0 = start_items
                .saturating_sub(items)
                .saturating_add(self.items - before.items);
            total.1 = start_bytes
                .saturating_sub(bytes)
                .saturating_add(self.bytes - before.bytes)
                .saturating_add(self.skipped - before.skipped);
        }
    }

    pub(crate) fn remaining(self) -> Option<(u64, u64)> {
        let (items, size) = self.total?;
        Some((
            items.checked_sub(self.items)?,
            size.checked_sub(self.skipped)?.checked_sub(self.bytes)?,
        ))
    }

    pub(crate) fn percent(self) -> Option<u64> {
        let (items, size) = self.remaining()?;
        let (done, left) = if self.bytes != 0 || size != 0 {
            (self.bytes, size)
        } else {
            (self.items, items)
        };
        (done + left != 0).then(|| ((done as u128 * 100 / (done + left) as u128) as u64).min(99))
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Snapshot {
    pub counts: Counts,
    // One filesystem component, without a terminator.
    pub(crate) name: [u8; 255],
    pub(crate) len: usize,
    pub verifying: bool,
}

/// A single writer and a single observer exchange a bounded value.
/// Keep the critical section free of I/O, allocation and other locks.
pub(crate) struct Slot<T> {
    busy: AtomicBool,
    data: UnsafeCell<T>,
}

// SAFETY: access exclusively borrows the contents under the acquire/release lock.
unsafe impl<T: Send> Sync for Slot<T> {}
impl<T> Slot<T> {
    pub const fn new(data: T) -> Self {
        Self {
            busy: AtomicBool::new(false),
            data: UnsafeCell::new(data),
        }
    }
    pub fn access<R>(&self, f: impl FnOnce(&mut T) -> R) -> R {
        while self
            .busy
            .compare_exchange_weak(false, true, Ordering::Acquire, Ordering::Relaxed)
            .is_err()
        {
            core::hint::spin_loop();
        }
        // SAFETY: successful acquire grants exclusive access until release.
        let result = f(unsafe { &mut *self.data.get() });
        self.busy.store(false, Ordering::Release);
        result
    }
}
pub(crate) struct Meter(Slot<Snapshot>);
impl Meter {
    pub fn new() -> Self {
        Self(Slot::new(Snapshot {
            counts: Counts::default(),
            name: [0; 255],
            len: 0,
            verifying: false,
        }))
    }
    pub fn snapshot(&self) -> Snapshot {
        self.0.access(|s| *s)
    }
    pub fn current(&self, path: &[u8]) {
        let name = basename(path);
        self.0.access(|s| {
            s.len = name.len().min(s.name.len());
            s.name[..s.len].copy_from_slice(&name[..s.len]);
        });
    }
    pub fn archive(&self, verifying: bool, files: u64, bytes: u64) {
        self.0.access(|s| {
            s.verifying = verifying;
            s.counts.items = files;
            s.counts.bytes = bytes;
        });
    }
    pub fn wrote(&self, count: usize) {
        self.0
            .access(|s| s.counts.bytes = s.counts.bytes.saturating_add(count as u64));
    }
    pub fn complete(&self, skipped: u64) {
        self.0.access(|s| {
            s.counts.items = s.counts.items.saturating_add(1);
            s.counts.skipped = s.counts.skipped.saturating_add(skipped);
        });
    }
    pub fn skip_errors(&self) {
        self.0.access(|s| s.counts.skip_errors = true);
    }

    // Remove only the unprocessed part of the skipped subtree. A write
    // or the final unlink of a move may fail after data has been counted.
    pub fn exclude(&self, path: &[u8], moving: bool, before: Counts, stop: &AtomicBool) {
        if before.total.is_none() {
            return;
        }
        let mode = if moving {
            Mode::Move(before.move_destination)
        } else {
            Mode::Copy
        };
        if let Ok((items, bytes)) = estimate(core::iter::once(bytes(&[path])), mode, stop) {
            self.0.access(|s| s.counts.exclude(before, items, bytes));
        }
    }

    // Deletion costs one unlink per entry regardless of file size. Count
    // without opening regular files, and keep the real traversal authoritative.
    pub fn count_deletion(
        &self,
        roots: impl Iterator<Item = Result<Buffer<u8>>>,
        stop: &AtomicBool,
    ) {
        self.0.access(|s| {
            s.counts.scanning = true;
            s.counts.deleting = true;
        });
        let total = estimate(roots, Mode::Delete, stop).ok();
        self.0.access(|s| {
            s.counts.scanning = false;
            s.counts.total = total;
        });
    }
    pub fn set_total(&self, total: Option<(u64, u64)>) {
        self.0.access(|s| s.counts.total = total);
    }

    pub fn begin(&self, source: &[u8], plan: &Plan) {
        self.current(source);
        self.0.access(|s| match plan {
            Plan::Continue(counts) => s.counts = *counts,
            Plan::Start(_) => s.counts.scanning = true,
        });
    }

    pub fn prepare(
        &self,
        plan: &Plan,
        source: &[u8],
        destination: &[u8],
        moving: bool,
        stop: &AtomicBool,
    ) {
        if let Plan::Start(paths) = plan {
            let dest = if moving {
                model::metadata(destination, p::FS_DIRECTORY_KIND)
                    .ok()
                    .map(|m| m.instance)
            } else {
                None
            };
            let total = paths.as_ref().and_then(|paths| {
                estimate(
                    core::iter::once(source)
                        .chain(paths.split(|&byte| byte == 0).filter(|p| !p.is_empty()))
                        .map(|p| bytes(&[p])),
                    if moving { Mode::Move(dest) } else { Mode::Copy },
                    stop,
                )
                .ok()
            });
            self.0.access(|s| {
                s.counts.move_destination = dest;
                s.counts.total = total;
                s.counts.scanning = false;
            });
        }
    }
}

pub(crate) enum Plan {
    Start(Option<Buffer<u8>>),
    Continue(Counts),
}

impl Plan {
    pub fn new(previous: Option<Counts>, queue: &[super::QueuedTransfer]) -> Self {
        if let Some(counts) = previous {
            return Self::Continue(counts);
        }
        let mut paths = Buffer::new();
        let copy = || -> Result<_> {
            // Counted VFS paths cannot contain NUL. Keep the queue in one mapping.
            for item in queue {
                paths.append(&item.source)?;
                paths.append(&[0])?;
            }
            Ok(paths)
        };
        Self::Start(copy().ok())
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Copy,
    Move(Option<u64>),
    Delete,
}

fn estimate(
    roots: impl Iterator<Item = Result<Buffer<u8>>>,
    mode: Mode,
    stop: &AtomicBool,
) -> Result<(u64, u64)> {
    let mut items = 0u64;
    let mut size = 0u64;
    let mut stack = Buffer::new();
    let mut name = [0; 255];
    for path in roots {
        model::checkpoint(stop)?;
        let path = path?;
        let kind = match model::kind(&path) {
            Ok(kind) => kind,
            Err(_) if mode != Mode::Delete => continue,
            Err(error) => return Err(error),
        };
        let mode = match mode {
            Mode::Move(Some(dest))
                if kind == p::FS_DIRECTORY_KIND
                    && model::metadata(&path, kind).is_ok_and(|m| m.instance != dest) =>
            {
                Mode::Copy
            }
            ref mode => *mode,
        };
        let mut next = Some((path, kind));
        loop {
            model::checkpoint(stop)?;
            if let Some((path, kind)) = next.take() {
                // Estimation is advisory. Only the real transfer prompts for
                // inaccessible entries and unsupported types.
                let mut counted = true;
                match kind {
                    kind if mode == Mode::Delete && kind != p::FS_DIRECTORY_KIND => {}
                    p::FS_FILE_KIND => {
                        if let Ok(info) = model::metadata(&path, kind) {
                            size = size.checked_add(info.bytes).ok_or(-75)?;
                        } else {
                            counted = false;
                        }
                    }
                    p::FS_DIRECTORY_KIND if matches!(mode, Mode::Move(_)) => {}
                    p::FS_DIRECTORY_KIND => {
                        let dir = match fs::open(
                            &path,
                            p::FS_DIRECTORY | p::FS_NOFOLLOW,
                            p::FS_ENUMERATE,
                            None,
                        ) {
                            Ok(dir) => dir,
                            Err(_) if mode == Mode::Copy => continue,
                            Err(error) => return Err(error),
                        };
                        stack.reserve_additional(1)?;
                        stack.push((path, dir, 0));
                    }
                    _ => counted = false,
                }
                if counted {
                    items = items.checked_add(1).ok_or(-75)?;
                }
            }
            let Some((parent, dir, cookie)) = stack.last_mut() else {
                break;
            };
            let entry = match fs::enumerate(dir, *cookie, &mut name) {
                Ok(entry) => entry,
                Err(_) if mode == Mode::Copy => None,
                Err(error) => return Err(error),
            };
            let Some(entry) = entry else {
                stack.pop();
                continue;
            };
            *cookie = entry.next_cookie;
            let name = &name[..entry.name_bytes as usize];
            if model::component(name) {
                next = Some((model::child(parent, name)?, entry.kind));
            }
        }
    }
    Ok((items, size))
}

#[cfg(test)]
#[test]
fn excluding_a_partial_folder_retires_only_outstanding_work() {
    let before = Counts {
        total: Some((12, 1200)),
        items: 1,
        bytes: 100,
        ..Counts::default()
    };
    let mut current = Counts {
        items: 3,
        bytes: 240,
        skipped: 100,
        skip_errors: true,
        ..before
    };
    current.exclude(before, 5, 500);
    assert_eq!(current.remaining(), Some((6, 600)));
    assert_eq!(current.bytes, 240);
    assert!(current.skip_errors);
    let meter = Meter::new();
    meter.begin(b"next", &Plan::Continue(current));
    assert!(meter.snapshot().counts.skip_errors);
    assert!(!Meter::new().snapshot().counts.skip_errors);
}
