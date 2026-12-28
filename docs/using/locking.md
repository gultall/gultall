# Session locking

M36a moves the Security dialog UI to the desktop shell. Init and the compositor
still own the secure display and seat handoff. [M36a desktop shell](../architecture/desktop-shell.md)

On a signed-in graphical desktop, **Ctrl+Alt+Del** opens **Gultall Security**.
Choose **Lock computer**, **Log out**, **Shut down**, **Restart**, or **Cancel** with
the pointer or keyboard. Tab and the arrow keys move the selection. Enter
activates it and Esc cancels. Starting with M40b, **Menu → Lock** also opens
the lock screen. The lock screen accepts the current session owner's password.

The compositor recognizes the chord on the managed seat before sending
Delete to the focused window. The modal captures pointer and keyboard
actions and resets any held client input. Ctrl+Alt+Escape retains the
existing compositor recovery behavior in the signed-in desktop. The
isolated lock screen has no desktop shortcuts. Logout and power actions
use the existing M32a kernel checks for the running desktop's identity and
session. Those actions are available in Gultall Security before locking.

Gultall Security replaces the whole scanout with the wallpaper and a two-column
action panel. The taskbar and windows stay concealed from opening the dialog
through the handoff into Lock. Cancelling redraws the retained desktop.
Regenerate the text-free artwork with `python3 tools/prepare_sas_art.py`
using Pillow and `rsvg-convert`. The compositor draws the labels, account
name and keyboard focus from live state.
[Gultall Security mockup](../../assets/desktop/security.svg)

## Trigger evaluation

Ctrl+Alt+Del opens Gultall Security. The separate physical power button opens the power dialog on both [tested ThinkPads](../getting-started/thinkpads.md).
[Power and firmware implementation](../architecture/shutdown.md#platform)

## Input, display and authentication ownership

The compositor keeps the scene, client connections and renderer workspace.
On Lock, its input worker stops at the current report boundary and parks.
Its renderer presents a full black frame, releases the existing graphics
lease, and sends one private request to init. Init suspends the compositor's
input domain on the seat, which discards its pending records and denies reads
and snapshots. The unprivileged clients retain
their existing access to submit window updates but receive no keyboard or
pointer events from the locked interval.

Init provisions two one-slot endpoints and one dormant worker per signed-in
desktop generation. The renderer can have one handoff outstanding.
Neither endpoint is published or delegated to
client applications. For every lock, init opens a separate display
description, creates a fresh greeter seat subscription, and starts the
existing trusted userspace greeter in password-only mode with fresh
sensitive credential channels. Sign-in and unlock are separate process
instances of the shipped executable. The unlock greeter has its own confined
kernel principal, associated with the active owner's session for retirement.
It has no account home, console stream, desktop IPC directory or power
eligibility. Kernel admission denies process creation and VFS writes and
mutation. Init starts this greeter only after suspending desktop seat
delivery. The helper waits for init to release its temporary grant source
before it accepts input. Physical state continues to update for the helper's reader.
Text console input remains deselected throughout.

The per-greeter verifier uses M32a's protected account store, Argon2id,
single in-flight request, buffer scrubbing, and minimum failure delay.
For unlock it resolves the owner by the immutable account UUID retained
at session admission. It consults the protected store at each attempt so
later password changes apply. Unlock does not create a session, rerun
login actions, or trust a username or account ID from the screen.

Init closes the helper's kernel session and private credential channels,
then waits for device-handle and verifier retirement before resuming the
compositor's seat domain and acknowledging the handoff. The renderer
funds and paints a new frame before waking the input worker. Its new
snapshot discards queued input through that boundary. Held keys and buttons
are ignored until a fresh press. Scene and input state use the
existing scene mutex. The renderer and input worker wait outside that mutex.
The lock worker owns the active greeter. Session retirement closes its
request endpoint, cancels any active handoff, and joins the worker before
releasing its borrowed resources. Init retries a failed helper while the
desktop remains concealed. Three consecutive launch or service failures
invoke the existing authenticated session teardown and return to sign-in.
A failed password or unavailable verifier leaves the screen locked.

The existing seat and login descriptors support two new operations
documented in the syscall reference and C and Rust libraries. Graphics,
IPC and spawn descriptor layouts retain their existing interfaces. The
private unlock protocol adds a one-byte startup signal on the reply channel.
