# A Ponderosa window from launch to close

Suppose you run `file-manager /source`, select a file and paste it into a
second folder. While the copy is running, you open another window. Where
does the click go? What keeps the window responsive? Who notices if the
compositor stops replying?

Start in [File Manager](../../userspace/applications/file_manager/file_manager.rs).
Most of the window machinery lives in the shared
[desktop client](../../userspace/libraries/desktop_client.rs).
This walkthrough uses the native Rust desktop client. The [hosted C API](../architecture/desktop-shell.md) pumps its windows together on one UI thread.
A simple single-window application can start at step 2 with one watchdog,
one client and a loop on its main UI thread.

## 1. Find the application

`payload_main` validates arguments and grants. It starts `manager_main`
on a larger stack and joins it, keeping the kernel's startup record alive.
[application::run](../../userspace/applications/file_manager/application.rs)
gets a lookup handle for the session directory. It resolves the path in
the caller's working directory, so two shells can both open `.` and get
different folders.

`forward` looks up the desktop and sends `BROWSER_CONNECT` with a reply
endpoint. The [compositor listener](../../userspace/desktop/compositor/compositor.rs)
serializes these requests. It starts a fixed `/bin/file-manager --host`
when needed, giving it directory lookup and a private launch inbox.
The listener keeps only the send end. If the last receiver disappears,
the next probe fails with a closed pipe and the listener can start a new
host. The launcher receives send access, queues the location and exits.
Success here means the request was queued. Opening the directory can
still fail later.

The launcher saves the caller's working directory before resolving Home,
which can change the process working directory. Both local commands and
forwarded launches resolve relative paths against that saved directory.
Only absolute locations and the Trash flag go through that inbox.
Commands such as desktop deletion execute in the invoking process.
Ctrl+N uses the inbox directly. Each host owns its progress window. Another application can link the
same file operation modules and keep independent progress.

## 2. Meet the threads

| Owner | State and work |
| --- | --- |
| Application loop | Accepts launches, joins finished browsers and displays the progress window |
| Browser UI thread | Owns one browser's client, font, frame, tabs, menus and dialogs |
| Watchdog thread | Checks pending reply deadlines across the process |
| File worker | Owns a request, performs filesystem I/O and publishes progress and a result |
| Compositor process | Routes input, manages windows and taskbar entries, and composes the desktop |

`Watchdog::start` runs once before client creation. `Browser::start`
pins a launch record in a mapping and starts `browser_main`. That thread
calls `browse`. The two browsers have separate mutable state. A dialog
can run a nested loop on one thread while the other browser continues to
receive clicks, paint and navigate. A worker can update its own counters
without borrowing a browser's UI state.

## 3. Connect and open

`browse` creates a `Window` and calls `Client::connect_desktop_drop`.
Follow `connect_bulk_options`, `connect_managed` and `establish` in the
desktop client. The client allocates its reply FIFO and sends a
`CONNECT` header with send access to that FIFO. The compositor reserves
a slot and replies with access to the connection's updates endpoint.

```text
browser ── CONNECT + send access to reply FIFO ──► desktop rendezvous
browser ◄── REPLY + send access to updates ────── compositor
browser ── open, pixels, title, keepalive ──────► updates
browser ◄── input, configure, replies ────────── reply FIFO
```

`open_configured` requests a title, icon and initial size. The compositor
determines the actual extent. Its configure serial identifies the
geometry to which the next uploaded frame belongs. Each connection has
a separate pair of endpoints, even when two windows share a process.
An owned dialog uses its parent's connection to request a child.

## 4. Follow one click through the event loop

Open [view::run](../../userspace/applications/file_manager/view.rs).
An idle browser blocks in `wait_event`. During a transfer it polls so it
can also sample progress and see cancellation. Input and synchronous
replies share the FIFO. Even while `wait_reply` is waiting for a frame
acknowledgment it can dispatch a button event. Release mutable borrows of
the window before making such a request.

1. The compositor translates a click into a window event. The client
   decodes it in `dispatch_event` and `handle_event`.
2. `WindowEvents::event` on `Window` updates selection or queues an action.
   A visual change marks the window dirty.
3. The next pass collects completed jobs, updates directory watches and
   menus, and checks the dirty flag and configure serial.
4. `Frame::present` draws into a private pixel buffer. The shared
   [frame code](../../userspace/libraries/fileops/progress.rs) publishes a
   full first image. Later it compares against the last acknowledged
   image and sends a patch covering the changed pixels.
5. The compositor validates the upload. If a resize made the serial
   stale, the browser discards the frame and repaints for the new size.

### A minimal loop

Here is the same control flow stripped down to a single solid-color
window. Assume the application imports the desktop helpers and supplies
a small PNG as `ICON`. It uses `desktop::*`,
`desktop_client::{Client, UploadError, Watchdog, WindowEvents}` and
`gultall_syscall as p`. The window changes color on each left-button press.
For clarity this sketch propagates upload errors. File Manager also
recovers from stale configure serials and allocation failures.

```rust
#[derive(Default)]
struct Swatch {
    size: (usize, usize),
    light: bool,
    dirty: bool,
    closed: bool,
}

impl WindowEvents for Swatch {
    fn closed(&self) -> bool { self.closed }

    fn event(&mut self, op: u64, a: u64, b: u64) -> Result<()> {
        match op {
            WINDOW_CONFIGURE => self.size = (a as usize, b as usize),
            WINDOW_BUTTON if b >> 32 == 1 && b as u32 == u32::from(p::BTN_LEFT) => {
                self.light = !self.light;
            }
            WINDOW_CLOSE => self.closed = true,
            _ => return Ok(()),
        }
        self.dirty = true;
        Ok(())
    }
}

fn run(startup: &p::Startup) -> Result<()> {
    let directory = application_directory(startup)?;
    let watchdog = Watchdog::start()?;
    let client = Client::connect_configured(directory.0, Swatch::default())?;
    client.open_configured(b"Swatch", ICON, (320, 200))?;
    let mut next = 0;
    loop {
        watchdog.check()?;
        let now = p::monotonic_time();
        if now >= next {
            client.keepalive(now)?;
            next = now.saturating_add(IDLE_DEADLINE / 3);
        }
        let frame = {
            let mut state = client.state.borrow_mut();
            if state.closed { return Ok(()); }
            core::mem::take(&mut state.dirty).then_some((state.size, state.light))
        };
        if let Some(((w, h), light)) = frame {
            let color = if light { 0xe3f2fa } else { 0x264e8c };
            client.publish_image(w, h, |_| color).map_err(UploadError::errno)?;
        } else {
            client.wait_event()?;
        }
    }
}
```

The braces around `borrow_mut` are important. If a click arrives during
`publish_image`, the dispatcher can borrow the state again and set
`dirty`. The next pass paints that change. Clearing the flag after the
upload could lose that click. Rust drops the client before the watchdog
because the function creates the client last.

## 5. Distinguish a slow copy from a lost connection

Before a blocking receive or round trip, `Timer::arm` records the reply
handle and a monotonic deadline under a mutex. The current
[protocol constants](../../userspace/libraries/desktop.rs) give the client
two seconds. A matching reply calls `accept` for that endpoint. If a
deadline expires, the watchdog shuts down that reply endpoint, waking
its blocked receiver. The client cannot safely treat a late reply as an
acknowledgment for another request. `Client::drop` retires its entry
before releasing the handle. A sibling's successful reply cannot clear
this deadline.

The compositor sends heartbeats so an idle browser's event wait returns.
The browser also sends keepalives. The compositor retires a silent peer
after five seconds. These checks cover communication. A thread spending
ten seconds in a local computation without an armed receive would still
starve its own event loop.

## 6. Paste a file and close the window

[clipboard_step](../../userspace/applications/file_manager/file_manager.rs)
collects the clipboard response. A multi-item paste builds a
[Queue](../../userspace/libraries/fileops/mod.rs). Each item becomes a
transfer request. A new paste gets its own batch in `Window::batches`.
The batch holds its queue, worker and progress monitor independently of
the current folder. Changing tabs leaves those workers running. [Monitor::start](../../userspace/libraries/fileops/progress.rs)
allocates stable storage and starts the worker. The worker checks paths,
reports bytes and items, publishes its result and sends a wake event.
`Window::collect` takes the result and advances the queue or refreshes the
listing. A conflict suspends the worker until the owning browser answers.

After approval, a [writer](../../userspace/libraries/fileops/writer.rs)
waits for any other managed writer to the same filesystem instance and
inode. This also covers hard links. The registry is process-local. Its
lock protects membership only, and the worker checks for cancellation
while waiting. A copy-based move retains its claim through source removal.

The [progress monitor](../../userspace/libraries/fileops/progress.rs)
publishes the batch on its first update. The application loop applies the
two-second display delay, samples the meter and removes finished jobs from
view even during a browser dialog. A batch waiting to start another source
stays visible so the user can still cancel it. Cancel signals the worker
directly. Successive workers share one cancellation flag.
The browser joins each worker before starting the next. Closing progress
minimizes it. Closing a busy browser also minimizes it until the work
finishes. The browser retains the worker and its conflict handling.

On teardown the browser stops its watch and joins outstanding work.
The application joins the browser before releasing its launch mapping.
Once idle, the host shuts down admission, drains queued launches and
releases its last clients before dropping the watchdog.

## Reuse the worker in another application

The native libraries are Rust source modules. Follow the two `#[path]`
declarations in File Manager for `fileops/mod.rs` and the optional
`fileops/progress.rs`. The engine uses the shared buffer, desktop IPC,
filesystem, launcher descriptor and file action helpers. It has no
dependency on File Manager's `Window` or its dialogs.

1. Build a `fileops::work::Operation`. For a group of copies use
   `fileops::Queue::new` with the sources in selection order. `next()`
   keeps a transfer description for error reporting alongside the request.
2. For the standard progress window, give each UI thread a `Channel` and
   each independent queue a `Monitor`. Call
   `monitor.start(request, client.event_sender())` for each job in the batch.
   Without a progress window use `Job::start`. Keep the job in the
   owning UI loop. Poll `conflict()` and reply with `answer(choice, repeat)`
   when a decision is needed. A caller without a dialog can choose a
   policy such as skipping an existing destination.
3. Read `job.progress()` for a snapshot. For the standard presentation,
   call `monitor.update(channel, action, now, !queue.is_empty())` in the
   owning UI loop before handling dialogs. Call
   `ProgressWindow::step` with all channels in the application loop.
   Clear pending items when `update` returns false or `monitor.cancelled()`
   is true at completion.
4. When `take()` returns an outcome, pass the successful counts or
   `None` to `queue.completed`. Drop the finished job to join the worker.
   Advance to the next item, or call `monitor.finish(channel)` at the end of the
   batch. Keep the wake endpoint alive until the worker has joined.

## Try it

Run `just test unit-file-manager` for the in-process checks. After
`just build`, run `just test file-progress` to drive a live guest and
inspect the screenshots in the printed output directory. To follow a
reply timeout in code, read `Timer::arm`, `watchdog`, `Attempt::expire`
and `Client::wait_reply` in that order.
