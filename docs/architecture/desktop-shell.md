# Separate graphical desktop shell

Init starts `/bin/desktop-shell` under the authenticated user's existing launch environment and session. The shell draws the teal desktop, dark panel, task buttons, launcher and Gultall Security. It discovers programs, updates personal Quick Launch preferences and launches applications using the M32a session and VFS rules. The compositor retains scanout, damage, client input, frames, stacking, focus, geometry, window state and Alt+Tab. [File Manager](../using/file-manager.md) runs as an ordinary application.

Press Ctrl+Alt+Shift+Esc to restart the shell. The compositor consumes the recovery gesture and asks the current shell to exit. Init observes its completion, shuts down its endpoints and launches a replacement. While no shell is attached, the compositor consumes the chord and drops the request. Ctrl+Alt+Esc without Shift still exits the compositor. The compositor keeps clients and the last accepted work-area reservation throughout shell replacement. Its public binding is published after presentation of the first production shell frame and remains available across replacements. The M17 graphics-only test profile retains its direct publication path.

Task buttons show the window's registered icon and title. Buttons for a minimized window still activate and restore it. Middle-clicking a task button requests its ordinary close operation. Middle-click a Quick Launch icon to unpin it, or use the existing right-click or Menu remove control. Press and release must target the same registration. This operation writes only the signed-in user's shortcut preferences. It preserves the other shortcuts' order and leaves running windows alone.

## Window visibility notifications

A managed top-level client can request `CONNECTION_VISIBILITY` (16384) on
`CONNECT`. Start exposed and publish the first image normally. After that,
the compositor sends `WINDOW_VISIBILITY` (57) when the state changes. The
first argument is exposed (0), covered (1) or minimized (2). The second is
zero. Focus and keyboard capture are independent of visibility. Clients
must continue to process configure, close and heartbeat messages in every
state. An older compositor can reject the option with EINVAL, in which
case the bulk client retries without it and keeps publishing as exposed.

The event worker checks the client area inside the work area against opaque
parts of higher managed windows. It ignores transient overlays. The check
runs under the scene lock when layout changes, with at most 256 window
and owner visits per opted-in client, including tool visibility checks.
Uncertain coverage counts as exposed.
The worker coalesces unsent changes separately from input and sends outside
the lock. After a successful send it records the delivered value and checks
for changes that raced with delivery.

Sand & Sparks keeps stepping a covered world but skips painting and
publication. It waits for events while minimized and redraws the full
window on exposure. The compositor retains the last published image for
taskbar previews while drawing is suspended.

## Session authority and lock

Init creates a private admission endpoint for each compositor. Only init retains its send right. For every shell incarnation init creates a new command/reply pair and grants the ordinary shell a command sender, reply receiver and session directory lookup. Init retains the shutdown rights. It attaches the other ends to the compositor over the private channel. The grants confer private shell IPC and session lookup authority. Ordinary window clients connect through the existing separate rendezvous.

During logout or compositor teardown init shuts down the pair and the admission endpoint. M32a retires all processes, directory bindings and session rights before the next user's login. Replacing a shell without logging out leaves the compositor alive and starts the replacement with fresh endpoints. Its first top-level snapshot includes minimized windows and the currently active window. Open-window identifiers are monotonically assigned within the compositor and survive shell replacement and allocation-slot reuse. Requests with retired identifiers return ENOENT.

The shell draws and handles the Security dialog. The compositor recognizes the secure attention chord even while the shell is detached. It discards any pending Alt+Tab selection as part of the scene-locked input transfer to Security. The compositor keeps client pixels concealed and retains modal input ownership through shell retirement. It drops inputs received while detached and sends a fresh Security request with the replacement's input reset. A pending shell restart has priority in the old shell's next poll and expires with that incarnation. Cancelling the dialog returns input to the active window. The compositor forwards authorized logout and power requests through its existing trusted M32a identity. A lock request from the current dialog invokes M34d's private init/greeter handoff. The renderer conceals scanout, init suspends the seat, and the compositor resynchronizes input after reacquisition. The shell and applications stay in the same session through unlock.

M40b adds a direct Menu lock request on the same private channel. The shell
sends it in the input epoch of the activation. The compositor requires the
current epoch, an available lock service, and Menu keyboard capture. It takes
modal ownership under the scene lock and starts the existing handoff before
the shell can release Menu capture. A stale request returns EAGAIN. A request
without the required capture or lock service returns EACCES.

## Private wire contract

The protocol uses the existing desktop little-endian header and IPC capability transfers. The header version, operation IDs, event codes and flags reside in [shell_protocol.rs](../../userspace/libraries/shell_protocol.rs). The role uses the existing public window and syscall interfaces.

- **Poll and snapshot.** A poll returns the viewport, top-level revision, input epoch, lock handoff state, pending panel-click acknowledgment and the ordered batch of input events since the last poll. A revision change requests a complete consistent snapshot. Each record contains the nonreused window ID, active and minimized flags, counted title and optional 24×24 straight-alpha icon. The snapshot ends with its captured revision. The next poll reports any newer change.
- **Taskbar actions.** A [window action list](../development/taskbar-actions.md#routing-and-lifetime) follows its window record when registered. The shell includes the list revision in each application invocation.
- **Layers and work area.** The shell sends an opaque desktop color plus a transparent viewport raster for the panel and the popup layer. For Security the raster covers privileged modal content over a concealed desktop. A frame begin declares the viewport, bottom reservation, launcher hit width and input epoch. Bounded IPC records carry runs of equal pixels. A commit validates the complete coverage and current epoch before replacing the prior immutable frame. A stale or incomplete update leaves publication unchanged. The compositor allocates staging outside the scene lock and uses the published layer bounds in its existing damage tracker.
- **Input and requests.** The compositor arbitrates pointer and keyboard input against client grabs, the shell panel, Menu and Security. It sends the launcher-key gesture separately from ordinary keys. Seat recovery, display changes and modal transitions invalidate input epochs. Consecutive pointer motion is coalesced. The finite input mailbox follows input-loss recovery semantics and resets a dropped gesture. After a panel release that may change focus, the compositor holds subsequent input reports until the shell acknowledges the processed click. This wait has a 100 ms deadline and runs outside the scene lock. A timed-out click invalidates its epoch. Commands carry the current epoch and stable window identity to activate, minimize, restore or request close.
- **Ownership under SMP.** The compositor scene lock owns role routing, top-level state and frame publication. IPC waits and pixel decoding occur outside that lock. Renderer pins keep published pixels immutable and live. The shell UI owns hit testing and the presentation snapshot. Its one VFS worker owns discovery, spawn and preference writes. A release/acquire mailbox transfers a single work item at a time, and subsequent work remains queued in the shell process. Preference edits retain descriptor identity across catalog publication.

The shell polls every 5 ms during normal use and transfers its pixels with run-length encoding. A poll after a window change transfers a full metadata snapshot. Buffered input, IPC packet size and raster size are bounded by the input policy and the compositor's accepted display budget. Window lists and queued work use fallible, dynamically funded storage. Failed catalog reads retain prior UI state where possible. Allocation or channel failures that end the shell leave window ownership with the compositor and trigger supervision.

## Application groups and floating tools

A managed document can delegate a sibling connection on its private updates
endpoint with `GROUP_CONNECT` (54), `MANAGED_CONNECTION` and the serial option.
The compositor derives a nonreused application identity from that document
under the scene lock. An arbitrary task ID cannot grant group membership.
The new connection retains its own event queue, uploads and failure lifetime.
Membership survives closure and slot reuse of the original document.

Documents remain separate taskbar and Alt+Tab targets. Activation raises the
group, preserves each modal family, and focuses the selected document or its
top modal child. A sibling with `GROUP_TOOL` has only a Close control and no
task entry. It accepts focus on click and stays above the group's documents
without blocking their input. Switching away hides tools while leaving the
documents visible. Alt+Tab back to the group's most recent document restores
the previously focused tool if both are visible on return. Selecting a
minimized document restores and activates it.
Selecting a document directly focuses that document or its top modal child.
Tools with no visible document stay hidden until explicitly closed or the
application exits. Owned dialogs retain their original owner lifetime.
When a sibling document or tool has focus, opening a dialog activates its
owner's family and raises it above floating tools until dismissal or a focus
change. A background application opening a dialog cannot take focus.

Native [File Manager](../development/desktop-event-loop.md) gives each
browser its own UI thread, root connection and dialog family. The process
runs one reply watchdog with up to 64 concurrent waits keyed by private
reply handle. A client still serializes its own requests. Expiration shuts
down only the affected reply FIFO. The application loop owns the progress
window and reads each published batch's meter directly. Cancel signals the
selected worker through the same batch's shared control state. A browser
dialog can delay collecting results without delaying cancellation.

The desktop rendezvous accepts `BROWSER_CONNECT` with the caller's account
selector and a reply endpoint. The listener compares that selector with
its own account to keep ordinary launches in a different account local.
The selector is supplied by the client and provides no authentication.
The listener launches only the fixed browser host with session lookup and
a new inbox. It returns send access to that inbox. Requests select a
browser location or Trash and cannot request command execution or a
filesystem mutation. The compositor stores no file operation state.

The [hosted API](../../userspace/libraries/ui.h) uses a single UI thread and
reply watchdog. Each pump pass polls each connection in turn, limiting the
queued input batch to eight per connection so a held key cannot monopolize a
pass. Synchronous uploads can dispatch more events while waiting for replies.
A closed form retires its clipboard worker and private endpoints before
reporting its generation to the caller. The caller may then free descriptors
and reject delayed work for the old generation. To profile transport cost
for [#50](https://github.com/gultall/gultall/issues/50), compare the bundled
`windows.c` example with one document and with all four windows under the
same input and display settings. Each instance adds one managed connection.

For the four 208×112 client areas exercised by the example, the configured
worker stacks total 128 KiB (4 × 32 KiB), compared with 364 KiB of XRGB pixels
for one complete frame across the four clients. The compositor attempts four
heartbeats per second per connection. Each client sends one keepalive every
5/3 seconds while regularly pumped. These are configuration costs, not CPU
measurements. The first pump separates initial painting from the four
`open` calls for measuring setup time. Keep the connection model until #50
can compare scheduler, setup and upload costs on the actual designer workload.
