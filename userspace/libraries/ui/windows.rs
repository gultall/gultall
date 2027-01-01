//! One UI continuation serves all connections. A process generation, never
//! a slot or address, is paired with the caller's stable control identity.
use super::*;
use crate::{Choice, Message, wire::MessageConfig};
const TOOL: u32 = 1;
const MODAL: u32 = 2;
const DEFER_CLOSE: u32 = 4;
const NO_MENU: u32 = 8;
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
    pub(super) generation: u64,
    pub(super) ids: &'static [u64],
    event: Option<Event>,
    flags: u32,
    pub(super) message: Option<Message<'static>>,
    pub(super) canvas: Option<canvas::Callback>,
    pub(super) mono: core::cell::RefCell<Option<gultall_text::Font>>,
}

impl Instance {
    pub(super) fn dismiss(&self, context: Context, choice: Choice) -> i64 {
        if self.flags & DEFER_CLOSE == 0 {
            return 1;
        }
        self.event.map_or(1, |f| {
            f(context, self.generation, 0, choice as u32, Span::default())
        })
    }
    pub(super) fn escape(&self) -> bool {
        self.flags & MODAL != 0
    }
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

    unsafe fn open(
        &mut self,
        d: &Descriptor,
        generation: u64,
        canvas: Option<canvas::Callback>,
        message: Option<Message<'static>>,
    ) -> Result<()> {
        if d.reserved != 0
            || d.flags & !(TOOL | MODAL | DEFER_CLOSE | NO_MENU) != 0
            || d.flags & (TOOL | MODAL) == TOOL | MODAL
            || (d.group == 0 && d.flags & (TOOL | MODAL) != 0)
            || (d.flags & DEFER_CLOSE != 0 && d.event.is_none())
        {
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
        let mut menus = Menus::standard(title)?;
        if d.flags & NO_MENU != 0 {
            menus.views = Buffer::new();
        }
        // SAFETY: descriptors and their captions remain live through disposal.
        let mut form = unsafe {
            build(
                d.width,
                d.height,
                d.controls,
                d.count,
                d.context,
                menus,
                canvas.is_some(),
            )?
        };
        form.instance = Some(Instance {
            generation,
            ids,
            event: d.event,
            flags: d.flags,
            message,
            canvas,
            mono: Default::default(),
        });
        let size = form.size;
        self.peers.reserve_additional(1)?;
        let tool = d.flags & TOOL != 0;
        let client = if d.group == 0 {
            let directory = login_directory()?;
            Client::connect_fitted(directory.0, form)?
        } else {
            let peer = &self.peers[self.index(d.group)?];
            if peer.tool {
                return Err(-22);
            }
            if d.flags & MODAL != 0 {
                Client::connect_owned(
                    &peer.window.client,
                    form,
                    OWNED_CLOSE_CHROME
                        | CONNECTION_SERIAL
                        | CONNECTION_LOCK_STATE
                        | CONNECTION_CLICK_TIMING,
                )?
            } else {
                Client::connect_sibling(&peer.window.client, form, tool)?
            }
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
    if descriptor.is_null() {
        return -22;
    }
    // SAFETY: size identifies the original descriptor prefix and, if present,
    // the optional function pointer immediately following its aligned context.
    let canvas = match unsafe { descriptor.cast::<usize>().read() } {
        n if n == size_of::<Descriptor>() => None,
        n if n == size_of::<Descriptor>() + size_of::<Option<canvas::Callback>>() => {
            // SAFETY: size includes this field. Both structures have pointer alignment.
            unsafe { descriptor.add(1).cast::<Option<canvas::Callback>>().read() }
        }
        _ => return -22,
    };
    access(true, |session, generation| {
        // SAFETY: caller retains the descriptor spans until disposal.
        unsafe { session.open(&*descriptor, generation, canvas, None)? };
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

#[unsafe(no_mangle)]
unsafe extern "C" fn gultall_ui_v2_message(
    owner: u64,
    config: *const MessageConfig,
    event: Option<Event>,
    context: Context,
    out: *mut u64,
) -> i64 {
    // SAFETY: the caller lends disjoint input and output records for this call.
    let Some(out) = (unsafe { out.as_mut() }) else {
        return -22;
    };
    *out = 0;
    // SAFETY: caller supplies a live configuration.
    let Some(config) = (unsafe { config.as_ref() }) else {
        return -22;
    };
    access(true, |session, generation| {
        // SAFETY: caller keeps all message strings live until disposal.
        let message = unsafe { crate::provider::decode_message(config)? };
        let (width, height) = message.size();
        let d = Descriptor {
            size: size_of::<Descriptor>(),
            title: config.title,
            width: width as u32,
            height: height as u32,
            controls: core::ptr::null(),
            ids: core::ptr::null(),
            count: 0,
            group: owner,
            flags: MODAL | DEFER_CLOSE,
            reserved: 0,
            event,
            context,
        };
        // SAFETY: no borrowed controls. The title lives as long as the message.
        unsafe { session.open(&d, generation, None, Some(message))? };
        *out = generation;
        Ok(0)
    })
}

#[unsafe(no_mangle)]
extern "C" fn gultall_ui_v2_update_display() -> i64 {
    access(false, |session, _| {
        for peer in session.peers.iter_mut() {
            peer.window.paint(&mut session.font)?;
        }
        Ok(0)
    })
}

// Use the desktop's text representation, including the managed connection's
// lifetime checks and deadline. No script runs while the session is borrowed.
#[unsafe(no_mangle)]
unsafe extern "C" fn gultall_ui_v2_clipboard(
    input: Span<u8>,
    output: *mut u8,
    capacity: usize,
) -> i64 {
    use crate::clipboard_client::{self as transport, Action, Job, Response};
    access(false, |session, _| {
        let client = &session.peers.first().ok_or(-116)?.window.client;
        let reading = input.data.is_null();
        let action = if reading {
            Action::FetchText(capacity)
        } else {
            // SAFETY: the caller supplies a readable span for this call.
            let text = unsafe { input.utf8()? };
            let mut item = Buffer::new();
            transport::append_representation(
                &mut item,
                crate::clipboard_wire::TEXT,
                text.as_bytes(),
            )?;
            Action::Publish(item)
        };
        let job = Job::start(
            client.updates.as_ref().ok_or(-5)?.0,
            client.event_sender(),
            action,
        )?;
        match job.finish() {
            Ok(Response::Committed) if !reading => Ok(0),
            Ok(Response::Selected(s)) if reading => {
                core::str::from_utf8(&s.data).map_err(|_| -84)?;
                if s.data.len() > capacity || output.is_null() {
                    return Err(-22);
                }
                // SAFETY: caller guarantees capacity writable bytes, distinct
                // from the transfer's privately allocated representation.
                unsafe { core::ptr::copy_nonoverlapping(s.data.as_ptr(), output, s.data.len()) };
                Ok(s.data.len() as i64)
            }
            Err(-61 | -95) if reading => Ok(0),
            Err(e) => Err(e),
            _ => Err(-5),
        }
    })
}

fn canvas_control(handle: u64, id: u64, capture: Option<bool>) -> i64 {
    access(false, |session, _| {
        let peer = &session.peers[session.index(handle)?];
        let mut form = peer.window.client.state.borrow_mut();
        let i = form
            .instance
            .as_ref()
            .ok_or(-116)?
            .ids
            .iter()
            .position(|&x| x == id)
            .ok_or(-116)?;
        if form.controls[i].control.kind != CANVAS {
            return Err(-22);
        }
        match capture {
            None => {
                form.focus = Some(i);
                form.dirty = true;
            }
            Some(true) => form.capture = Some(i),
            Some(false) if form.capture == Some(i) => form.capture = None,
            Some(false) => {}
        }
        Ok(0)
    })
}

#[unsafe(no_mangle)]
extern "C" fn gultall_ui_v2_focus(handle: u64, id: u64) -> i64 {
    canvas_control(handle, id, None)
}

#[unsafe(no_mangle)]
extern "C" fn gultall_ui_v2_capture_pointer(handle: u64, id: u64, enabled: u32) -> i64 {
    if enabled > 1 {
        return -22;
    }
    canvas_control(handle, id, Some(enabled != 0))
}

#[unsafe(no_mangle)]
unsafe extern "C" fn gultall_ui_v2_placement(
    handle: u64,
    restore: u32,
    xywh: *mut [u32; 4],
) -> i64 {
    // SAFETY: caller lends an exclusive four-element array through this call.
    let Some(xywh) = (unsafe { xywh.as_mut() }) else {
        return -22;
    };
    access(false, |session, _| {
        let client = &session.peers[session.index(handle)?].window.client;
        match restore {
            1 => {
                let [x, y, w, h] = *xywh;
                client.request(
                    WINDOW_RESTORE,
                    Configure::extent(x, y),
                    Configure::extent(w, h),
                )?;
            }
            0 => {
                client.request(WINDOW_PLACEMENT, 0, 0)?;
                *xywh = client.state.borrow_mut().placement.take().ok_or(-5)?;
            }
            _ => return Err(-22),
        }
        Ok(0)
    })
}

#[unsafe(no_mangle)]
unsafe extern "C" fn gultall_ui_v2_open_file(
    owner: u64,
    title: Span<u8>,
    home: Span<u8>,
    initial: Span<u8>,
    output: *mut u8,
    capacity: usize,
) -> i64 {
    if output.is_null() {
        return -22;
    }
    access(false, |session, _| {
        let parent = &session.peers[session.index(owner)?].window.client;
        // SAFETY: caller lends the input spans until the owned dialog closes.
        let (title, home, initial) = unsafe { (title.utf8()?, home.option()?, initial.option()?) };
        let Some(selection) = crate::ui_dialogs::pick(
            parent,
            &mut session.font,
            title,
            crate::Mode::Open,
            home,
            initial,
            b"",
        )?
        else {
            return Ok(0);
        };
        let path = selection.path();
        // A lossy conversion could identify a different project in the caller.
        core::str::from_utf8(path).map_err(|_| -84i64)?;
        if path.len() > capacity {
            return Err(-34);
        }
        // SAFETY: caller supplies a separate writable buffer of capacity bytes.
        unsafe { core::ptr::copy_nonoverlapping(path.as_ptr(), output, path.len()) };
        Ok(path.len() as i64)
    })
}
