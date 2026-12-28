# Shutdown and reboot

Run `shutdown` or `reboot` from Terminal or use the graphical power controls.
The system checks the authenticated session's local power permission.
See the [power ABI](syscalls.md#call-54-local-power-and-logout-m32a) and
[service authority design](../design/service-authority.md).

## Native storage and service retirement

Before committing, init places its supervisor in a suspended state and asks
the kernel to check the firmware action, fund its drain continuation and
flush writable native volumes in root, data and manual mount order. The
flush acquires each checkpoint writer gate, finishes pending transactions
and commits captured shared mapped bytes before the device flush. A failed
preflight releases the gates and leaves the session usable. Forced preflight
can proceed past volume EIO, with possible data loss. A dirty mapped hole
can return ENOSPC (-28), and an update beyond the journal transaction
capacity can return E2BIG (-7), for either power policy. The transition
keeps the acquired gates after successful preflight. There is no dirty ramfs writeback, and
virtio-fs has no guest dirty cache. Acknowledged host writes retain the M25b
visibility guarantee. Host power-loss durability still requires host sync.

The kernel closes new process publication when preflight succeeds. An
intrusive registry pins processes through their existing member-task
ownership. The short registry lock covers publication and retirement, and
cancellation runs after releasing it. Each published process receives a
cancellation request. The kernel waits for quiescence and deferred retirement
using the existing scheduler and reapers. On ext4 volumes that flushed
successfully during preflight, a second mapped writeback pass captures
stores that raced the first snapshot. A failure at this stage is reported
on the emergency framebuffer and serial console. Ordinary power halts
and forced power proceeds to firmware. Kernel
workers stay available to complete device I/O and cleanup. The ext4 gate
defers any newly retired orphan cleanup. Its committed on-disk orphan entries
remain recoverable at next mount. Only the active transition retains the
checkpoint. Preflight failures preserve the running session.

Applications must save their own unsaved documents before requesting
shutdown. There is no general cooperative service stop protocol.
The kernel uses the existing process cancellation and I/O settlement rules.

## Platform

On QEMU Q35, shutdown uses ACPI S5 and reboot uses the FADT reset register.
A firmware transition that unexpectedly returns after commit produces
framebuffer and serial diagnostics. On physical machines, the firmware
and embedded controller can require additional AML operations. See the
[ThinkPad profiles](../getting-started/thinkpads.md) for observed shutdown
and restart behavior.
