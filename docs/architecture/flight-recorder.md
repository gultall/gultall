# Kernel flight recorder and emergency display

The normal image keeps a bounded, volatile history. A local operator can
inspect it even if launching a new executable fails. See the
[controls and capture procedure](../getting-started/troubleshooting.md#storage-diagnostics).

## Recording

Use `crate::flight::flight_record!` with an explicit, fixed-size
`crate::flight::Event` and add its rendering to the panel. Events must be
safe for local display before authentication. Keep file contents, paths,
user strings, registers containing addresses and device serials out of the
history. Producers supply values and static labels. The display formats
them later. Keep critical failures and infrequent state changes enabled by
default. Gate high-rate events on the relevant category flag.

The 256 KiB ring holds several thousand records at the current event size.
It is separate from the public kernel message ring. The producer tries an
IRQ-safe lock once, counts contention drops, samples monotonic time and
appends in sequence order. A failed clock sample retains the preceding
timestamp. The first recorded storage failure has a separate retained copy
for the boot. This can be a recovered failure, so compare it with the recent
events and kernel log. Snapshot cursors identify absolute positions and can
report eviction while the system continues recording.

Storage records mount outcomes, USB selection and power transitions,
transport failures before recovery, recovery, failed block I/O and permanent
loss. The optional `flight-recorder=storage` kernel argument includes normal
partition requests. `flight-recorder=all` enables all current verbose
categories. Unknown categories produce a boot warning. Fault events come
from process crash publication before crash report queue admission or
executable digest work. The recorder never needs crashd or a writable disk.

## Display and ownership

The filesystem registers the permanent backing device identities of mounted
boot volumes. USB slot or host retirement, NVMe isolation after lost completion
and virtio-blk retirement notify the block layer. Only retirement of the
mounted system device requests automatic entry. A recovered transfer, an
unrelated disk and separate data disk loss cannot force this transition.
The loss reason is stored independently of recorder capacity.

Physical input and device-loss notifications update a small view and wake
the graphics workers. No device callback renders pixels. The worker owns
presentation and teardown, so it can draw directly into the firmware
aperture or the existing virtio GPU image without allocating a new surface.
It keeps ordinary presentation from replacing the panel. Closing the
panel redraws the desktop from its staging buffer. A firmware text console
uses the existing RAM shadow for restoration. Only the public kernel log
is replayed on the panel.

This depends on functioning kernel scheduling and display hardware. It does
not provide a panic debugger, recovery shell or persistent log. USB
disconnection may only be recognized on the next transfer.

If the system disk disappears while init is paging in, init's existing
fatal-exit policy still applies. The panic handler can show a static loss
summary on the firmware framebuffer, including the panic message and a
best-effort copy of the first failure. It never waits for worker progress,
the view lock or the recorder lock. There is no navigation after a panic.

## Guest checks

Build with `just build`. Run `just test flight-recorder --backend usb` to
remove a disposable USB root after startup. The `firmware` and `gpu`
variants change the capacity of a disposable virtio system disk to trigger
driver retirement. The GPU case also retires an unrelated disk first.
The `startup` variant triggers loss during desktop startup without a
keyboard. Add `--accel tcg` for software emulation. Each run prints its
directory under `build/` with the serial log and display captures.
