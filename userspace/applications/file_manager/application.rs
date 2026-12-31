//! One session host, with an independent UI continuation per browser.
//! The host joins browsers and presents their shared operation list.
use super::*;
use core::sync::atomic::{AtomicBool, Ordering};

fn forward(session: u64, path: &[u8], trash: bool) -> Result<()> {
    let desktop = lookup(session)?;
    let response = endpoint(1, HEADER, 1)?;
    let deadline = p::monotonic_time().saturating_add(REPLY_DEADLINE);
    loop {
        send(
            desktop.0,
            &header(BROWSER_CONNECT, browser_identity(), 0),
            Some(&p::Attachment {
                handle: response.0,
                rights: p::SEND,
            }),
        )?;
        let mut reply = [0; HEADER];
        let (n, sender) = loop {
            match try_receive(response.0, &mut reply, true) {
                Err(-11) if p::monotonic_time() < deadline => sleep(TICK)?,
                result => break result?,
            }
        };
        let Some((REPLY, status, BROWSER_CONNECT)) = decode(&reply[..n]) else {
            return Err(-5);
        };
        if status != 0 {
            return Err(status as i64);
        }
        let sender = sender.ok_or(-5)?;
        match enqueue(sender.0, path, trash) {
            // Last window closed during the handshake. Only retry a message
            // known not to have entered the old host's FIFO.
            Err(-32 | -11) if p::monotonic_time() < deadline => sleep(TICK)?,
            result => return result,
        }
    }
}

pub(super) fn enqueue(inbox: u64, path: &[u8], trash: bool) -> Result<()> {
    if path.len() > FILE_DRAG_PATH {
        return Err(-36);
    }
    let mut packet = [0; BROWSER_PACKET];
    packet[..HEADER].copy_from_slice(&header(BROWSER_CONNECT, u64::from(trash), 0));
    packet[HEADER..HEADER + path.len()].copy_from_slice(path);
    send(inbox, &packet[..HEADER + path.len()], None)
}

fn location(packet: &[u8]) -> Option<(&[u8], bool)> {
    let (BROWSER_CONNECT, trash @ 0..=1, 0) = decode(packet)? else {
        return None;
    };
    let path = &packet[HEADER..];
    (path.starts_with(b"/") && !path.contains(&0)).then_some((path, trash == 1))
}

struct Launch {
    startup: u64,
    watchdog: u64,
    session: Session,
    packet: Buffer<u8>,
    start_cwd: Buffer<u8>,
    channel: progress::Channel,
    done: AtomicBool,
    failed: AtomicBool,
}

struct Browser {
    storage: Mapping,
    completion: Handle,
}
impl Browser {
    fn start(
        startup: &p::Startup,
        watchdog: &Watchdog,
        session: Session,
        packet: &[u8],
        start_cwd: Buffer<u8>,
    ) -> Result<Self> {
        let storage = Mapping::new(size_of::<Launch>())?;
        let ptr = storage.ptr.cast::<Launch>();
        // SAFETY: the fresh mapping is aligned and pinned until after join.
        unsafe {
            ptr.as_ptr().write(Launch {
                startup: startup as *const _ as u64,
                watchdog: watchdog as *const _ as u64,
                session,
                packet: bytes(&[packet])?,
                start_cwd,
                channel: progress::Channel::new(),
                done: AtomicBool::new(false),
                failed: AtomicBool::new(false),
            })
        };
        match thread_with_stack(browser_entry, ptr.as_ptr() as u64, 128 * 1024) {
            Ok(completion) => Ok(Self {
                storage,
                completion,
            }),
            Err(error) => {
                // SAFETY: the browser never started.
                unsafe { ptr.as_ptr().drop_in_place() };
                Err(error)
            }
        }
    }
    fn launch(&self) -> &Launch {
        // SAFETY: storage is initialized before publication and owned until join.
        unsafe { self.storage.ptr.cast::<Launch>().as_ref() }
    }
}

impl Drop for Browser {
    fn drop(&mut self) {
        if join(&self.completion).is_err() {
            p::exit_status(1);
        }
        // SAFETY: the UI continuation and all its workers have exited.
        unsafe { self.storage.ptr.cast::<Launch>().as_ptr().drop_in_place() };
    }
}

entry!(browser_entry, browser_main);
extern "C" fn browser_main(raw: u64) -> ! {
    // SAFETY: run retains startup, watchdog and the mapping through join.
    let launch = unsafe { &*(raw as *const Launch) };
    // SAFETY: the startup record is immutable and retained through join.
    let startup = unsafe { &*(launch.startup as *const p::Startup) };
    // SAFETY: the application owns the watchdog until all browsers have joined.
    let watchdog = unsafe { &*(launch.watchdog as *const Watchdog) };
    let result = browse(
        startup,
        launch.session,
        watchdog,
        &launch.channel,
        location(&launch.packet),
        &launch.start_cwd,
    );
    if result.is_err() {
        launch.failed.store(true, Ordering::Relaxed);
    }
    launch.done.store(true, Ordering::Release);
    thread_exit()
}

pub(super) fn run(startup: &p::Startup) -> Result<()> {
    let session = application_directory(startup)?;
    // SAFETY: validated startup remains live through the application loop.
    let flag = unsafe { argument(startup, 1) };
    // Resolving HOME uses chdir. Preserve the caller's directory before
    // that happens, including for commands that stay in this process.
    let mut start_cwd = Buffer::new();
    let inbox = if flag == Some(b"--host") {
        Some(grant(
            startup,
            1,
            p::ENDPOINT,
            p::SEND | p::RECEIVE | p::SHUTDOWN,
        )?)
    } else {
        start_cwd = model::cwd()?;
        let mut env = p::Environment::new();
        // SAFETY: validated immutable environment and arguments.
        unsafe { env.from_startup(startup) }?;
        let home = model::resolve_directory(
            env.get(b"HOME")?
                .filter(|p| p.starts_with(b"/"))
                .unwrap_or(b"/"),
        )?;
        let trash = flag == Some(b"--trash");
        let operand = match flag {
            Some(b"--properties" | b"--desktop-trash" | b"--desktop-delete") => None,
            Some(b"--activate") => {
                let path = model::absolute(
                    // SAFETY: the validated operand lives for the entire launch.
                    unsafe { argument(startup, 2) }.ok_or(-22)?,
                    &start_cwd,
                    &home,
                )?;
                let (path, kind) = model::follow(path)?;
                // A folder may have a default action. Keep execution and its
                // confirmation in the invoking process with its environment.
                if kind == p::FS_DIRECTORY_KIND
                    && (folder_actions::preference(env.get(b"HOME")?)? == Preference::Never
                        || !Folder::open_for_browsing(&path)?
                            .actions()
                            .any(|a| a.default))
                {
                    Some(path)
                } else {
                    None
                }
            }
            None | Some(b"--trash") => Some(home),
            other => {
                let path = if other == Some(b"--") {
                    // SAFETY: the validated operand lives for the entire launch.
                    unsafe { argument(startup, 2) }
                } else {
                    other
                };
                Some(model::absolute(path.ok_or(-22)?, &start_cwd, &home)?)
            }
        };
        if let Some(path) = operand
            && forward(session.0, &path, trash).is_ok()
        {
            return Ok(());
        }
        None
    };
    let watchdog = Watchdog::start()?;
    // SAFETY: the process retains startup through the last window join.
    let mut font = unsafe { ui_font::from_startup(startup, 2 * 1024 * 1024, 512 * 1024) }?;
    let mut windows = Buffer::<Browser>::new();
    let mut progress = progress::ProgressWindow::default();
    let mut failed = false;
    if inbox.is_none() {
        append(
            &mut windows,
            Browser::start(startup, &watchdog, Session(session.0, None), &[], start_cwd)?,
        )?;
    }
    let mut idle = p::monotonic_time();
    let mut retiring = false;
    loop {
        watchdog.check()?;
        for i in (0..windows.len()).rev() {
            let launch = windows[i].launch();
            if launch.done.load(Ordering::Acquire) {
                failed |= launch.failed.load(Ordering::Relaxed);
                drop(windows.swap_remove(i));
                idle = p::monotonic_time();
            }
        }
        if let Some(inbox) = &inbox {
            let mut packet = [0; BROWSER_PACKET];
            for _ in 0..16 {
                match try_receive(inbox.0, &mut packet, false) {
                    Ok((n, _)) if location(&packet[..n]).is_some() => {
                        let result = windows.reserve_additional(1).and_then(|()| {
                            Browser::start(
                                startup,
                                &watchdog,
                                Session(session.0, Some(inbox.0)),
                                &packet[..n],
                                Buffer::new(), // Forwarded paths are already absolute.
                            )
                        });
                        match result {
                            Ok(window) => windows.push(window),
                            Err(_) => log(b"file-manager: cannot open window\n"),
                        }
                    }
                    Ok(_) => {}
                    Err(-11 | -32) => break,
                    Err(e) => return Err(e),
                }
            }
        }
        if windows.is_empty() {
            if retiring || inbox.is_none() {
                break;
            }
            if p::monotonic_time().saturating_sub(idle) > REPLY_DEADLINE {
                // Close admission before draining requests already accepted.
                shutdown(inbox.as_ref().unwrap().0);
                retiring = true;
                continue;
            }
        }
        progress.step(
            session.0,
            ICON,
            &mut font,
            windows.iter().map(|w| &w.launch().channel),
        );
        sleep(2 * TICK)?;
    }
    if failed { Err(-5) } else { Ok(()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn forwarded_locations_cannot_select_commands() {
        let mut packet = header(BROWSER_CONNECT, 0, 0).to_vec();
        for path in [b"--desktop-delete".as_slice(), b"relative", b"/a\0b"] {
            packet.truncate(HEADER);
            packet.extend_from_slice(path);
            assert!(location(&packet).is_none());
        }
        packet.truncate(HEADER);
        packet.extend_from_slice(b"/path with spaces");
        assert_eq!(
            location(&packet),
            Some((b"/path with spaces".as_slice(), false))
        );
    }
}
