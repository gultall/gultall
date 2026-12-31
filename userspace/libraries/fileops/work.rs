//! A worker owns its request until the caller joins it. A conflict can
//! suspend recursive work without retaining a UI lock.
use super::{
    meter::{Meter, Plan, Snapshot},
    model, trash,
};
use crate::{
    buffer::Buffer,
    desktop::{self, Handle, Mapping, Result, header, join, send, thread_with_stack},
};
use core::{
    cell::UnsafeCell,
    ptr::NonNull,
    sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering},
};
use gultall_syscall as p;

pub(crate) trait Request: Send + 'static {
    type Output: Send;
    fn prepare(&self, meter: &Meter);
    fn run(&self, shared: &Context) -> Result<Self::Output>;
}
pub(crate) enum Operation {
    Extract(super::archive::Extraction),

    TrashItem(Buffer<u8>, u64),
    TrashRestore(trash::Entry, Option<Buffer<u8>>),
    TrashDelete(Buffer<trash::Entry>),
    Delete(Buffer<trash::DeleteTarget>),

    Transfer {
        source: Buffer<u8>,
        destination: Buffer<u8>,
        kind: u64,
        moving: bool,
        plan: Plan,
        guard: Option<model::TransferGuard>,
        default: Option<ChoiceOnConflict>,
    },
}
pub(crate) enum Outcome {
    Transfer,
    Extracted(bool),
    TrashUnavailable(i64),
}
impl Request for Operation {
    type Output = Outcome;
    fn prepare(&self, meter: &Meter) {
        if let Self::Transfer { source, plan, .. } = self {
            meter.begin(source, plan);
        }
    }
    fn run(&self, shared: &Context) -> Result<Outcome> {
        let stop = &shared.stop;
        match self {
            Self::Extract(request) => request
                .run(
                    stop,
                    &shared.decoder,
                    &Conflicts {
                        shared,
                        default: core::cell::Cell::new(None),
                    },
                )
                .map(Outcome::Extracted)
                .or_else(|error| {
                    model::checkpoint(stop)?;
                    Err(error)
                }),

            Self::TrashItem(path, kind) => {
                shared.meter.current(path);
                trash::move_item(path, *kind, stop).map(|outcome| match outcome {
                    trash::Move::Moved => Outcome::Transfer,
                    trash::Move::Unavailable(error) => Outcome::TrashUnavailable(error),
                })
            }
            Self::TrashRestore(entry, directory) => {
                shared.meter.current(entry.name());
                trash::restore(entry, directory.as_deref(), stop).map(|()| Outcome::Transfer)
            }
            Self::TrashDelete(entries) => {
                let mut failure = None;
                shared.meter.count_deletion(
                    entries.iter().map(|e| model::child(&e.directory, b"data")),
                    stop,
                );
                for entry in entries.iter() {
                    shared.meter.current(entry.name());
                    model::checkpoint(stop)?;
                    if let Err(error) = trash::delete(entry, stop, &shared.meter) {
                        failure.get_or_insert(error);
                    } else {
                        shared.meter.complete(0);
                    }
                }
                failure.map_or(Ok(Outcome::Transfer), Err)
            }
            Self::Delete(targets) => {
                let mut failure = None;
                shared.meter.count_deletion(
                    targets
                        .iter()
                        .map(|target| crate::launcher_descriptor::bytes(&[&target.path])),
                    stop,
                );
                for target in targets.iter() {
                    shared.meter.current(&target.path);
                    model::checkpoint(stop)?;
                    if let Err(error) = target.delete(stop, &shared.meter) {
                        failure.get_or_insert(error);
                    } else {
                        shared.meter.complete(0);
                    }
                }
                failure.map_or(Ok(Outcome::Transfer), Err)
            }

            Self::Transfer {
                source,
                destination,
                kind,
                moving,
                plan,
                guard,
                default,
            } => {
                let conflicts = Conflicts {
                    shared,
                    default: core::cell::Cell::new(*default),
                };
                shared
                    .meter
                    .prepare(plan, source, destination, *moving, stop);
                model::checkpoint(stop)?;
                let before = shared.meter.snapshot().counts;
                // Validate queued entries here so a stale or inaccessible
                // selection gets the same decision as a nested failure.
                let mut actual = *kind;
                let result = model::kind(source).and_then(|found| {
                    if *kind != 0 && *kind != found {
                        return Err(-116);
                    }
                    actual = found;
                    if !matches!(found, p::FS_DIRECTORY_KIND | p::FS_FILE_KIND) {
                        return Err(-95);
                    }
                    model::transfer(
                        source,
                        destination,
                        found,
                        *moving,
                        guard.as_ref(),
                        stop,
                        &conflicts,
                    )
                });
                if let Err(code) = result {
                    let target = model::child(destination, super::basename(source))?;
                    conflicts.failure(
                        source,
                        &target,
                        Failure {
                            code,
                            kind: actual,
                            moving: *moving,
                        },
                        before,
                    )?;
                }
                Ok(Outcome::Transfer)
            }
        }
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum ChoiceOnConflict {
    Skip,
    Overwrite,
}

#[derive(Clone, Copy)]
pub(crate) struct Failure {
    pub code: i64,
    pub kind: u64,
    pub moving: bool,
}
pub(crate) struct Conflict {
    pub failure: Option<Failure>,
    pub direct: bool,
    pub source: Buffer<u8>,
    pub target: Buffer<u8>,
}

const IDLE: u32 = 0;
const ASK: u32 = 1;
const CANCEL: u32 = 2;
const SKIP: u32 = 3;
const OVERWRITE: u32 = 4;
const REPEAT: u32 = 8;

/// Only the worker calls choose. It retains its place in a recursive copy
/// and its handles across each owner-modal prompt without holding UI locks.
pub(crate) struct Conflicts<'a> {
    shared: &'a Context,
    default: core::cell::Cell<Option<ChoiceOnConflict>>,
}

impl Conflicts<'_> {
    pub fn progress(&self, verifying: bool, files: u64, bytes: u64) {
        self.shared.meter.archive(verifying, files, bytes);
        let _ = send(self.shared.wake, &header(0x100, 0, 0), None);
    }

    pub fn meter(&self) -> &Meter {
        &self.shared.meter
    }

    pub fn choose(&self, source: &[u8], target: &[u8], direct: bool) -> Result<ChoiceOnConflict> {
        if let Some(choice) = self.default.get() {
            return Ok(choice);
        }
        self.ask(source, target, direct, None)
    }

    pub fn failure(
        &self,
        source: &[u8],
        target: &[u8],
        failure: Failure,
        before: super::meter::Counts,
    ) -> Result<()> {
        model::checkpoint(&self.shared.stop)?;
        if failure.code == -125 {
            return Err(-125);
        }
        if !self.meter().snapshot().counts.skip_errors {
            self.ask(source, target, false, Some(failure))?;
        }
        if matches!(failure.kind, p::FS_DIRECTORY_KIND | p::FS_FILE_KIND | 0) {
            self.meter()
                .exclude(source, failure.moving, before, &self.shared.stop);
        }
        model::checkpoint(&self.shared.stop)
    }

    fn ask(
        &self,
        source: &[u8],
        target: &[u8],
        direct: bool,
        failure: Option<Failure>,
    ) -> Result<ChoiceOnConflict> {
        let conflict = Conflict {
            failure,
            direct,
            source: crate::launcher_descriptor::bytes(&[source])?,
            target: crate::launcher_descriptor::bytes(&[target])?,
        };
        let shared = self.shared;
        // SAFETY: only the worker writes before publishing ASK. It cannot
        // reuse this slot until the UI releases its answer after taking it.
        unsafe { *shared.conflict.get() = Some(conflict) };
        let state = &shared.decision;
        state
            .compare_exchange(IDLE, ASK, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| -125)?;
        let _ = send(shared.wake, &header(0x100, 0, 0), None);
        loop {
            let answer = state.load(Ordering::Acquire);
            let choice = match answer & !REPEAT {
                ASK => match p::futex_wait(state, ASK, None) {
                    0 | -11 => continue,
                    error => return Err(error),
                },
                SKIP => ChoiceOnConflict::Skip,
                OVERWRITE if failure.is_none() => ChoiceOnConflict::Overwrite,
                _ => return Err(-125),
            };
            state
                .compare_exchange(answer, IDLE, Ordering::AcqRel, Ordering::Acquire)
                .map_err(|_| -125)?;
            if answer & REPEAT != 0 {
                if failure.is_some() {
                    self.meter().skip_errors();
                } else {
                    self.default.set(Some(choice));
                }
            }
            return Ok(choice);
        }
    }
}

pub(crate) struct Signals {
    decision: AtomicU32,
    pub(crate) finished: AtomicBool,
    pub(crate) stop: AtomicBool,
    pub(crate) decoder: AtomicU64,
    pub(crate) meter: Meter,
}

impl Signals {
    fn new() -> Self {
        Self {
            decision: AtomicU32::new(IDLE),
            finished: AtomicBool::new(false),
            stop: AtomicBool::new(false),
            decoder: AtomicU64::new(0),
            meter: Meter::new(),
        }
    }

    pub fn cancel(&self) {
        // Pair with the registration handshake in Reader::start. Either
        // cancel observes the decoder or the worker sees stop before it
        // instructs the helper to begin reading the archive.
        self.stop.store(true, Ordering::SeqCst);
        let pid = self.decoder.swap(0, Ordering::SeqCst);
        if pid != 0 {
            // Exit can race this request. Closing the helper's pipe wakes
            // the worker even while libarchive is skipping a large member.
            let _ = p::process_terminate(pid);
        }
        let state = &self.decision;
        if state.swap(CANCEL, Ordering::AcqRel) == ASK {
            p::futex_wake(state, 1);
        }
    }

    pub fn asking(&self) -> bool {
        self.decision.load(Ordering::Acquire) == ASK
    }

    pub fn cancelled(&self) -> bool {
        self.stop.load(Ordering::Acquire)
    }
}

/// The monitor, progress channel and successive workers share one set of
/// signals. A click can race the browser joining a worker or closing a row.
struct SharedSignals {
    refs: AtomicU64,
    in_use: AtomicBool,
    size: usize,
    signals: Signals,
}

pub(crate) struct Control(NonNull<SharedSignals>);

// SAFETY: all shared state is atomic or protected by the meter's slot.
unsafe impl Send for Control {}

impl Control {
    pub fn new() -> Result<Self> {
        let store = Mapping::new(size_of::<SharedSignals>())?;
        let ptr = store.ptr.cast::<SharedSignals>();
        // SAFETY: this new aligned mapping is private until publication.
        unsafe {
            ptr.as_ptr().write(SharedSignals {
                refs: AtomicU64::new(1),
                in_use: AtomicBool::new(false),
                size: store.size,
                signals: Signals::new(),
            })
        };
        core::mem::forget(store);
        Ok(Self(ptr))
    }

    fn shared(&self) -> &SharedSignals {
        // SAFETY: each Control retains the mapping through its last use.
        unsafe { self.0.as_ref() }
    }
}

impl core::ops::Deref for Control {
    type Target = Signals;
    fn deref(&self) -> &Signals {
        &self.shared().signals
    }
}

impl Clone for Control {
    fn clone(&self) -> Self {
        self.shared().refs.fetch_add(1, Ordering::Relaxed);
        Self(self.0)
    }
}

impl Drop for Control {
    fn drop(&mut self) {
        if self.shared().refs.fetch_sub(1, Ordering::AcqRel) == 1 {
            let size = self.shared().size;
            // SAFETY: only the last reference releases the mapping.
            unsafe { self.0.as_ptr().drop_in_place() };
            drop(Mapping {
                ptr: self.0.cast(),
                size,
            });
        }
    }
}

// Local jobs (including every icon lookup) already have page-backed storage.
// Keeping signals inline avoids another page allocation for each of them.
#[allow(clippy::large_enum_variant)]
enum ControlOwner {
    Local(Signals),
    Batch(Control),
}

impl Drop for ControlOwner {
    fn drop(&mut self) {
        if let Self::Batch(control) = self {
            control.shared().in_use.store(false, Ordering::Release);
        }
    }
}

pub(crate) struct Context {
    execute: unsafe fn(u64),
    conflict: UnsafeCell<Option<Conflict>>,
    wake: u64,
    control: ControlOwner,
}

impl core::ops::Deref for Context {
    type Target = Signals;
    fn deref(&self) -> &Signals {
        match &self.control {
            ControlOwner::Local(signals) => signals,
            ControlOwner::Batch(control) => control,
        }
    }
}

// Context is first so the common thread entry can dispatch the typed worker.
#[repr(C)]
struct Shared<T: Request> {
    context: Context,
    task: T,
    output: UnsafeCell<Option<Result<T::Output>>>,
}

pub(crate) struct Job<T: Request> {
    ptr: NonNull<Shared<T>>,
    completion: Handle,
    _store: Mapping,
}

impl<T: Request> Job<T> {
    pub fn start(task: T, wake: u64) -> Result<Self> {
        Self::spawn(task, wake, ControlOwner::Local(Signals::new()))
    }

    pub fn managed(task: T, wake: u64, control: &Control) -> Result<Self> {
        model::checkpoint(&control.stop)?;
        // Only a joined job can hand off its decision and completion slots.
        // Dropping the owner releases this claim even on a failed spawn.
        if control.shared().in_use.swap(true, Ordering::AcqRel) {
            return Err(-16);
        }
        Self::spawn(task, wake, ControlOwner::Batch(control.clone()))
    }

    fn spawn(task: T, wake: u64, control: ControlOwner) -> Result<Self> {
        let store = Mapping::new(size_of::<Shared<T>>())?;
        let ptr = store.ptr.cast::<Shared<T>>();
        // A queued item may be painted before the scheduler starts its worker.
        // Preserve the previous totals even across that first frame.
        let context = Context {
            execute: execute::<T>,
            conflict: UnsafeCell::new(None),
            wake,
            control,
        };
        context.finished.store(false, Ordering::Release);
        task.prepare(&context.meter);
        // SAFETY: the mapping is aligned and exclusively owns an initialized
        // Shared before spawn makes it available to the worker.
        unsafe {
            ptr.as_ptr().write(Shared {
                context,
                task,
                output: UnsafeCell::new(None),
            });
        }
        match thread_with_stack(worker_entry, ptr.as_ptr() as u64, 128 * 1024) {
            Ok(completion) => Ok(Self {
                ptr,
                completion,
                _store: store,
            }),
            Err(error) => {
                // SAFETY: thread creation failed; only this scope owns Shared.
                unsafe { ptr.as_ptr().drop_in_place() };
                Err(error)
            }
        }
    }

    fn shared(&self) -> &Shared<T> {
        // SAFETY: initialized in start and retained until after the join.
        unsafe { self.ptr.as_ref() }
    }

    pub fn progress(&self) -> Snapshot {
        self.shared().context.meter.snapshot()
    }

    pub fn cancel(&self) {
        self.shared().context.cancel();
    }

    pub fn conflict(&mut self) -> Option<Conflict> {
        let shared = self.shared();
        if shared.context.decision.load(Ordering::Acquire) != ASK {
            return None;
        }
        // SAFETY: the UI exclusively takes a published request. Worker
        // waits for the reply and cancellation joins it before freeing Shared.
        unsafe { &mut *shared.context.conflict.get() }.take()
    }

    pub fn answer(&self, choice: Option<ChoiceOnConflict>, repeat: bool) {
        let answer = match choice {
            None => CANCEL,
            Some(ChoiceOnConflict::Skip) => SKIP,
            Some(ChoiceOnConflict::Overwrite) => OVERWRITE,
        } | if repeat { REPEAT } else { 0 };
        let state = &self.shared().context.decision;
        if state
            .compare_exchange(ASK, answer, Ordering::Release, Ordering::Relaxed)
            .is_ok()
        {
            p::futex_wake(state, 1);
        }
    }

    pub fn take(&mut self) -> Option<Result<T::Output>> {
        let shared = self.shared();
        if !shared.context.finished.load(Ordering::Acquire) {
            return None;
        }
        // SAFETY: the worker published once and no longer accesses the slot.
        // The window owns the only mutable Job reference.
        unsafe { &mut *shared.output.get() }.take()
    }
}

impl<T: Request> Drop for Job<T> {
    fn drop(&mut self) {
        // A completed worker hands its signals on to the next queued source.
        if !self.shared().context.finished.load(Ordering::Acquire) {
            self.cancel();
        }
        if join(&self.completion).is_err() {
            p::exit_status(1);
        }
        // SAFETY: the worker has retired and Shared is exclusively owned.
        unsafe { self.ptr.as_ptr().drop_in_place() };
    }
}

desktop::entry!(worker_entry, worker_main);
extern "C" fn worker_main(raw: u64) -> ! {
    // SAFETY: Shared is repr(C), starts with Context and is pinned until join.
    unsafe { ((*(raw as *const Context)).execute)(raw) };
    desktop::thread_exit()
}
unsafe fn execute<T: Request>(raw: u64) {
    // SAFETY: start installed this monomorphization for this Shared<T>.
    let shared = unsafe { &*(raw as *const Shared<T>) };
    let result =
        model::checkpoint(&shared.context.stop).and_then(|()| shared.task.run(&shared.context));
    shared.context.decoder.store(0, Ordering::SeqCst);
    // SAFETY: worker publishes once before the owner takes the slot.
    unsafe { *shared.output.get() = Some(result) };
    shared.context.finished.store(true, Ordering::Release);
    let _ = send(shared.context.wake, &header(0x100, 0, 0), None);
}
