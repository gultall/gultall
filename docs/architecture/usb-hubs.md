# USB hub hot-plug

Connect a USB 2.0 hub or a USB 3.0 SuperSpeed hub to the native xHCI
controller after boot. Each logical side of a USB 3.0 hub is discovered
on its own root port. A USB 2.0 mouse receiver and a SuperSpeed drive
on the same physical hub therefore have different root port paths.

Run `lsusb` or open **Control Panel > System > Hardware** to see each
root or downstream path and its negotiated speed. Press F5 in Hardware
to refresh. A path such as `7.3` means downstream port 3 on the hub
attached to root port 7. A removable disk at that path uses
`/dev/usb7.3` and partition names such as `/dev/usb7.3p1`. Reconnecting
a device at the same path creates a fresh identity.

Use `dmesg -w` to watch for `USB: removed` messages. Each entry gives
the device kind, port path, vendor and product IDs, and PCI controller.
Removing a hub retires each known device below it. A device can also
leave the inventory when its driver gives up after a failure.

A supported composite HID device contributes a keyboard and a mouse to
the same seat. They have independent interrupt endpoints, DMA regions,
decoders, and input registrations. Both registrations retire when the
USB connection disappears.

## Host operation

The USB worker powers downstream ports according to the hub descriptor.
It waits for power stabilization and an initial scan, then uses the hub's
interrupt-IN change bitmap to select downstream status requests. A new
connection must pass debounce, reset, and reset recovery before address
assignment. For a high-speed hub providing a transaction translator,
low- and full-speed child slots carry the parent hub slot and downstream
port. The driver uses the default single transaction translator on
hubs that offer either a shared or per-port translator.

The [management lock](usb-storage.md#requests-and-timeouts) serializes
configuration and slot retirement. The worker releases the controller
lock while waiting for a hub control response. The worker itself handles
both hub discovery and input delivery, so a slow response can delay
input processing. Root and downstream reset delays span worker polls.

When retiring a hub the worker detaches all storage identities in the
subtree and invalidates their sleeping requests under the controller lock
before issuing the first Disable Slot. It settles each child's DMA before
disabling the parent slot and drops input registrations outside the locks. Storage opens retain their attachment
identity and fail after retirement even if the same port is reused.
Devfs cleanup runs outside the gate. Allocation and slot exhaustion
leave discovery retryable.

Interrupt bookkeeping is allocated independently for each channel before
submitting its first transfer. Allocation exhaustion defers arming that
channel until a later worker poll. Pending hub status work, sibling
channels and disk I/O can continue. A transfer fault still requires the
normal slot retirement or controller fencing to settle DMA.

Runtime discovery covers one external hub tier and the 15 ports
representable in one xHCI route nibble. It supports USB 3.0 SuperSpeed
downstream links. SuperSpeedPlus downstream speed negotiation and
cascaded hubs require additional qualification.

## Boot through an external hub

Before mounting the system volume, the native controller scans connected
root ports and the first tier of downstream hub ports. It uses the
checksummed GPT disk identifier to select one BOT device. The normal
mount path validates the configured root and data partition identities.
The boot scan retains the selected slot and its upstream hub so startup
can mount the volumes without resetting the drive or its parent. The
hot-plug worker takes over the hub and can publish sibling devices. It
reserves the mounted child's port and fences the controller if the
mounted connection disappears. Boot-disk I/O checks the hub's downstream
connection latch before sending a BOT request. Explicit USB selective
suspend remains available on the direct root-port path.

`/sys/usb` keeps its version-2 JSON header and numeric root `port` field.
The additive `path` and `speed` strings describe topology and link
speed. The new `kind` values are `hub` and `keyboard-mouse`. The report
samples rows independently in path order. The filesystem, device,
seat, and input syscall contracts and C and Rust wrappers continue to
serve these operations with their existing layouts and errors.

The controller context and hub requests follow the
[Intel xHCI specification](https://cdrdv2-public.intel.com/625472/625472_xHCI_Rev1_2b.pdf)
and the [USB hub class definitions](https://github.com/torvalds/linux/blob/master/include/uapi/linux/usb/ch11.h).
