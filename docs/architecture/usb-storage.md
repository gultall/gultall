# Native USB Attached SCSI

Gultall selects the SuperSpeed UAS alternate setting when the controller
supports a four-entry primary stream array and the device offers command,
status, data-in and data-out pipes with the required directions and streams.
The xHCI slot is configured before selecting a nonzero alternate setting.
Bulk-Only Transport remains available when the device offers it and UAS
selection is unavailable. The `lsusb` output and System Properties show the
selected transport. The existing `/sys/usb` storage kind includes an optional
`transport` field.

The controller owns the command ring, stream arrays and transfer rings.
Each capable slot reserves five DMA pages in the existing device domain
before activation. Two nonzero stream IDs have independent status rings,
data rings and buffers. The command ring is shared because its endpoint
does not use streams. Page-sized block transfers can submit two disjoint
SCSI commands together. Each transfer event is matched by slot, endpoint
and TRB address, and each status IU is checked against its command tag.
A device lock orders requests and flushes on each disk. BOT has private
receive and transmit pages per slot. UAS uses its per-tag pages. All DMA
staging remains private to xHCI.

## Requests and timeouts

Published disks take their device lock before the controller lock. The
controller lock protects ring updates and completion dispatch. After a
short poll the requester releases it while sleeping, retaining its device
lock. Other requesters and the hotplug worker route completions for parked
slots to their owners. A UAS tag can produce one command, one status and
one data completion. The inbox holds this maximum across both tags.
A successful Disable Slot clears queued events and changes the generation
before slot reuse. A returning waiter checks that generation before DMA
access. Removal never waits for the device lock under the controller lock.
Enumeration and controller management remain synchronous.

One monotonic deadline covers the whole command, including the BOT command,
data and status phases. Reads and writes have 30 seconds and cache flushes
have 60 seconds. Probe and management transfers retain their short limits.
Look in `dmesg` for slow admission and command timings in microseconds.

A failed direct BOT read can leave a live transfer. Quiesce both endpoints,
advance their dequeue pointers past cancelled work, reset the interface and
clear the IN and OUT halts. Report the original failure even if the next
command can proceed. An uncertain write or flush, failed reset, or loss
of identity retires the affected storage slot. A retired boot disk remains
unavailable to its original filesystem.

A fault leaves the slot's resources pinned. A successful Disable Slot
settles DMA before the rings and stream contexts can be cleared and reused.
An uncertain slot retirement uses the controller's existing halt and
domain-revocation path. A failed published write can have reached the
device. The storage stack does not replay it over Bulk-Only Transport.

The initial SCSI disk profile uses LUN 0, 512-byte logical sectors and
READ CAPACITY(10). Selective root-port suspend is limited to the existing
Bulk-Only path. Firmware and the board-specific native xHCI takeover
determine whether Gultall can use a controller at boot.

## Removable media

The session automounter reads the filesystem label before mounting.
A usable label becomes the name under `/mnt`. A collision adds the partition
device name in parentheses, with the device name and numbered device names
available when those entries already exist. File Manager uses the mounted
name. The desktop background menu can show or hide mounted volume icons
without affecting the mounts. The volume actions re-resolve the attachment
by its devfs identities. Dragged volume positions are remembered for the
attachment during the session, but a remembered or dropped position never
covers a saved icon or another volume: if it would, the volume takes the
first free grid cell and forgets the conflicting spot, and reconnecting
assigns a free cell.

Each online removable whole disk is published under `/sys/disk/usb<port>-<seq>/stats`
alongside its devfs nodes, with `device_name` set to the reusable `usb<port>`
name, and retired when the attachment is removed. Open report handles retain a
reference to their own attachment and never sample a replacement. Reconnecting
on the same port allocates a new sequence ID so Resource Monitor starts a fresh
rate baseline even between samples, while labeling each disk by its
`device_name`.
