//! One UI continuation serves all connections. A process generation, never
//! a slot or address, is paired with the caller's stable control identity.
use super::*;
use core::cell::UnsafeCell;

type Event = extern "C" fn(Context, u64, u64, u32, Span<u8>) -> i64;

#[repr(C)]
struct Descriptor {
    size: usize,
    title: Span<u8>,
    width: u32,
    height: u32,
    controls: *const Control,
    ids: *const u64,
    count: usize,
    group: u64,
    flags: u32,
    reserved: u32,
    event: Option<Event>,
    context: Context,
}

pub(super) struct Instance {
    generation: u64,
    ids: &'static [u64],
    event: Option<Event>,
}

impl Instance {
    pub(super) fn notify(&self, context: Context, index: usize, value: u32, text: Span<u8>) -> i64 {
        self.event.map_or(0, |f| {
            f(context, self.generation, self.ids[index], value, text)
        })
    }
}

struct Peer {
    generation: u64,
    tool: bool,
    window: Window<'static>,
}

struct Session {
    // Connections retire before their shared watchdog.
    peers: Buffer<Peer>,
    font: gultall_text::Font,
    watchdog: Watchdog,
}

impl Session {
    fn start() -> Result<Self> {
        Ok(Self {
            peers: Buffer::new(),
            font: ui_font::open(None, 2 * 1024 * 1024, 256 * 1024)?,
            watchdog: Watchdog::start()?,
        })
    }

    fn index(&self, generation: u64) -> Result<usize> {
        self.peers
            .iter()
            .position(|p| p.generation == generation)
            .ok_or(-116)
    }

    unsafe fn open(&mut self, d: &Descriptor, generation: u64) -> Result<()> {
        if d.reserved != 0 || d.flags > 1 || (d.group == 0 && d.flags == 1) {
            return Err(-22);
        }
        // SAFETY: the caller retains descriptors, title and IDs until close.
        let (title, ids) = unsafe {
            (
                d.title.utf8()?,
                Span {
                    data: d.ids,
                    len: d.count,
                }
                .get()?,
            )
        };
        for (i, &id) in ids.iter().enumerate() {
            if id == 0 || ids[..i].contains(&id) {
                return Err(-22);
            }
        }
        let menus = Menus::standard(title)?;
        // SAFETY: descriptors and their captions remain live through disposal.
        let mut form = unsafe { build(d.width, d.height, d.controls, d.count, d.context, menus)? };
        form.instance = Some(Instance {
            generation,
            ids,
            event: d.event,
        });
        let size = form.size;
        self.peers.reserve_additional(1)?;
        let tool = d.flags == 1;
        let client = if d.group == 0 {
            let directory = login_directory()?;
            Client::connect_fitted(directory.0, form)?
        } else {
            let peer = &self.peers[self.index(d.group)?];
            if peer.tool {
                return Err(-22);
            }
            Client::connect_sibling(&peer.window.client, form, tool)?
        };
        client.open_configured(title.as_bytes(), &[], size)?;
        // First publication is deferred to pump, after the handle is returned.
        self.peers.push(Peer {
            generation,
            tool,
            window: Window::new(client),
        });
        Ok(())
    }

    fn pump(&mut self, closed: &mut u64) -> Result<i64> {
        self.watchdog.check()?;
        let mut worked = false;
        for (i, peer) in self.peers.iter_mut().enumerate() {
            let window = &mut peer.window;
            let outcome = (|| {
                // A busy producer cannot starve subsequent connections.
                for _ in 0..8 {
                    if !window.client.poll_event()? {
                        break;
                    }
                    worked = true;
                    if window.client.state.borrow().closed {
                        break;
                    }
                }
                worked |= window.step(&mut self.font)?;
                let state = window.client.state.borrow();
                state.error.map_or(Ok(state.closed), Err)
            })();
            if outcome != Ok(false) {
                *closed = peer.generation;
                self.peers.swap_remove(i);
                return outcome.map(|_| 1);
            }
        }
        Ok(i64::from(worked))
    }
}

struct Registry {
    last: u64,
    session: Option<Session>,
}

struct Shared(UnsafeCell<Registry>);
// SAFETY: BUSY grants exclusive access for one complete ABI call, including
// callbacks. The ABI requires thread affinity for all borrowed application data.
unsafe impl Sync for Shared {}
static REGISTRY: Shared = Shared(UnsafeCell::new(Registry {
    last: 0,
    session: None,
}));
static BUSY: AtomicBool = AtomicBool::new(false);

fn access(open: bool, operation: impl FnOnce(&mut Session, u64) -> Result<i64>) -> i64 {
    if BUSY.swap(true, Ordering::Acquire) {
        return -16;
    }
    // SAFETY: the guard excludes all other accesses, including recursion.
    let registry = unsafe { &mut *REGISTRY.0.get() };
    let result = (|| {
        if open {
            registry.last = registry.last.checked_add(1).ok_or(-75)?;
            if registry.session.is_none() {
                if ACTIVE.swap(true, Ordering::Acquire) {
                    return Err(-16);
                }
                registry.session =
                    Some(Session::start().inspect_err(|_| ACTIVE.store(false, Ordering::Release))?);
            }
        }
        operation(registry.session.as_mut().ok_or(-116)?, registry.last)
    })();
    if registry
        .session
        .as_ref()
        .is_some_and(|s| s.peers.is_empty())
    {
        registry.session = None;
        ACTIVE.store(false, Ordering::Release);
    }
    BUSY.store(false, Ordering::Release);
    result.unwrap_or_else(|e| e)
}

#[unsafe(no_mangle)]
unsafe extern "C" fn gultall_ui_v2_open(descriptor: *const Descriptor, out: *mut u64) -> i64 {
    // SAFETY: caller lends disjoint, aligned input and output for this call.
    let Some(out) = (unsafe { out.as_mut() }) else {
        return -22;
    };
    *out = 0;
    if descriptor.is_null()
        // SAFETY: size is the first field of every descriptor version.
        || unsafe { descriptor.cast::<usize>().read() } != size_of::<Descriptor>()
    {
        return -22;
    }
    access(true, |session, generation| {
        // SAFETY: size identifies this descriptor and caller retains its spans.
        unsafe { session.open(&*descriptor, generation)? };
        *out = generation;
        Ok(0)
    })
}

#[unsafe(no_mangle)]
unsafe extern "C" fn gultall_ui_v2_pump(closed: *mut u64) -> i64 {
    // SAFETY: caller supplies exclusive writable storage for one handle.
    let Some(closed) = (unsafe { closed.as_mut() }) else {
        return -22;
    };
    *closed = 0;
    access(false, |session, _| session.pump(closed))
}

#[unsafe(no_mangle)]
extern "C" fn gultall_ui_v2_close(handle: u64) -> i64 {
    access(false, |session, _| {
        let index = session.index(handle)?;
        session.peers.swap_remove(index);
        Ok(0)
    })
}

#[unsafe(no_mangle)]
extern "C" fn gultall_ui_v2_invalidate(handle: u64) -> i64 {
    access(false, |session, _| {
        session.peers[session.index(handle)?]
            .window
            .client
            .state
            .borrow_mut()
            .dirty = true;
        Ok(0)
    })
}
