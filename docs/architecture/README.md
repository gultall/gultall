# How Gultall works

Follow one interaction from machine startup to a program opening a file. Each section links to the relevant implementation and interface contracts. For the original tradeoffs see [design records](../design/README.md).

## Start the machine

The [UEFI loader](../../loader/) hands control to the kernel. The [boot sequence](boot.md) ends in a user session managed by [init](../../userspace/services/init/init.rs). Platform services include [interrupts and clocks](interrupts-and-clocks.md), [system time](time.md), [time zone configuration](time-zones.md) and [shutdown and restart](shutdown.md).

## Isolate processes and pass requests

The kernel manages physical memory, per-process address spaces, the [kernel heap](kernel-heap.md) and thread scheduling. [Task dispatch](../../kernel/src/process/task.rs) implements the [native syscall ABI](syscalls.md). User programs call it through [C](../../userspace/libraries/gultall.h) or [Rust](../../userspace/libraries/gultall.rs) bindings.

Processes exchange messages and handles through [IPC](../../kernel/src/ipc/mod.rs). A handle conveys specific rights. A process that can display a window does not automatically have the desktop shell's private authority to manage other windows. See the [session design](../design/sessions.md) and [handle transfer rules](../design/handle-transfer.md).

## Deliver input and draw a window

[Keyboard input](keyboard-input.md) can come from built-in devices or [USB input devices](usb-input.md) connected through [hubs](usb-hubs.md). The [compositor](../../userspace/desktop/compositor/compositor.rs) routes input, manages window geometry and presents [graphics surfaces](graphics-surfaces.md). The [desktop shell](desktop-shell.md) implements the launcher, task buttons, [tray and clock](tray-and-clock.md). [Terminal](terminal-rendering.md) renders output from programs running under a separate command shell.

## Open and save files

The [virtual filesystem](vfs.md) resolves paths in the [mounted namespace](filesystem-layout.md) and checks access using the caller's credentials. [Ext4 I/O](ext4-io.md) backs the system and data volumes. Other paths may refer to [removable media](removable-media.md), [USB storage](usb-storage.md) or a [shared host directory](host-sharing.md). The backing store determines when changes become durable.

## Connect to a network

The [virtio-net driver](virtio-net.md) supplies Ethernet frames to the [network stack](../../kernel/src/network/) on QEMU.
