# Native ext4 read caching and writeback

Native system volumes use a clean cache shared by all opens and by the
filesystem reader used for executable mappings. Each raw cache entry
identifies a physical block within one mounted volume. A file read still
verifies its inode, mapping and ACL. The cache holds private block images
and copies them to callers. The executable pager uses this same reader to
populate clean VM image frames. Ordinary private file mappings continue to
use their existing inode leases and private pages.

The VM clean-image key is `(mounted instance, leased inode number, file-page
offset)`. Executable admission excludes content mutation, and the inode lease
prevents number reuse while an image admission or a clean-page pin survives.
Namespace replacement therefore selects a new key without affecting old
mappings. A refault on the old admission still uses its pinned extent tree.

The boot root sizes its clean cache at mount in 2,048-block increments.
With 4 KiB blocks it budgets one sixteenth of free RAM, rounded down to
8 MiB increments with an 8 MiB minimum and 256 MiB maximum. The kernel
allocates entries on demand. Frame pressure can detach whole sets and
free their backing before reclaiming mapped image pages. Other cached
volumes retain their 2,048-block limit. A failed cache allocation leaves
ordinary I/O available.

On a read-only volume, an executable lease can remember up to 32 verified
consecutive 4 KiB blocks within one extent and block group. Each block
must pass the allocation and metadata checks. Full-page hits copy cached
bytes directly to the faulting frame. A cache miss repeats the mapping
checks. The reader checkpoint excludes a concurrent remount, and writable
volumes always go through the overlay-aware reader.

The checkpoint writer invalidates each
modified home block. Readers check for accepted dirty images before looking
in the clean cache. Recovery sectors bypass the clean cache. Aligned file
reads can fetch eight verified consecutive blocks together. Virtio-blk uses
an indirect descriptor chain when negotiated and the ordinary block path
handles devices with smaller limits. Failed speculative reads fall back to
the requested block. The file syscall retains its exact user-copy prefix
rules.

Native ext4 I/O stages up to sixteen data blocks in a transaction and
reduces the batch if journal capacity, free space or allocation requires it.
The writeback queue holds data, inode and allocation metadata together.
Other opens see accepted sizes and bytes, and new writers see reserved
blocks. System volumes queue up to 32 journal images and allow 20 ms for
successive writes to join a batch. Removable data mounts can fill one
JBD2 descriptor (at most 254 images with 4 KiB blocks). Their worker
allows 500 ms to combine writes so a slow device can spread the cost of
each cache flush across more data. A full queue commits before admitting
more data. Explicit synchronization and clean unmount drain pending
writes without waiting for the timer. The worker keeps its volume alive
independently of the original writer.

On cached removable ext4, recursive copies can opt into
`FS_BUFFERED_CREATE`. The writer gate protects allocation and publication
of each new file against the same dirty images as its data. Several creates
can share a commit. File Manager syncs the volume at tree completion.

For newly allocated file blocks on these mounts, writeback first drains
older journal records that might replay into reused blocks. It writes the
new data to its home addresses in physical order and flushes the device
before committing the metadata that makes those addresses reachable.
Overwrites of allocated blocks, unwritten extent conversions and metadata
remain journaled. System volumes retain full data journaling.

Call 68, `fsync`, publishes the mounted volume's accepted writes to the
rolling JBD2 journal so crash recovery can replay them. Call 27's `FS_SYNC`
flag requests a durable journal commit before returning each positive write
prefix on a regular file. Native stage and temporary opens, account-owner
audit cells and internal installer, crash and runas storage writes retain
synchronous completion. Other namespace updates and truncation commit after
earlier accepted writes; `Volume::power_flush` (manual unmount, shutdown
and installer sealing) drains all committed journal records to their home
blocks, clears the recovery flag when orphan rules permit it, and flushes
the device. A live mounted volume retains the recovery flag between batches
until a clean drain. If allocation fails before the first journal write can
reach the device, the dirty images stay visible and the foreground caller or
volume worker can retry. An indeterminate publication or checkpoint error
fences the volume and surfaces through `fsync`. Multi-transaction JBD2
recovery validates and replays consecutive committed transactions in order,
including across ring and sequence wraparound.
[Native filesystem ABI](syscalls.md#call-68--synchronize-native-file-data-and-metadata).

## Writable shared mappings

Native ext4 keeps a VM-facing cache indexed by inode incarnation and page
offset within the mounted volume. Pages are initialized from the accepted
ext4 read view, which includes pending journal images. An ordinary write
updates a resident page after its byte prefix is accepted. Ordinary reads
use resident bytes in preference to journal or home images. The raw block
cache and rolling journal still handle storage reads and publication.

A mapping admission holds a VFS location and a writable inode grant. A
resident translation holds its own frame reference. The volume counts
cache pins separately from VFS references in the inode registry. When mappings
are removed, frames stay pinned through the acknowledged TLB shootdown.
The checkpoint writer serializes ordinary mutations, cache insertion and
writeback capture. VM faults and synchronization release the VM lock before
taking the checkpoint. A concurrent unmap cannot retarget an admitted fill or
synchronization to a different file.

Mapped writes use coherent machine memory accesses. The writeback worker and
explicit sync capture live bytes and compare them against the last accepted
storage image. A page with a live VM reference remains eligible on every pass,
including when a new store lands during publication of an older snapshot.
A page can leave the cache after successful processing only when it had no
VM or fill pins before capture. The checkpoint writer excludes a new pin at
that point. Writeback uses the existing journal transaction builder including
extent allocation, timestamps, and clearing set-ID on content changes.
Only bytes below EOF enter a transaction. Allocation failure can be retried
without dropping data for a linked inode or an unlinked inode still in use.
Under the checkpoint writer, an exclusive cached page can be discarded when
the current inode has zero links and no VFS references. The writer excludes
new fills and inode reuse. Outstanding mappings, fills and range syncs hold
VFS references, and a translation retains its frame through shootdown.
Releasing the last cache pin lets the orphan worker reclaim blocks even
if writing a dirty page would require free space on a full volume.
[M46h](../design/shared-mappings.md) allows resize under live mappings. The checkpoint
writer revokes affected pages through the VM before size publication. A
busy pin causes a retry outside the writer. A shrink can release blocks
without first writing discarded bytes. After commit, retire whole pages
past EOF and clear the retained tail. On growth, clear old padding before
copying accepted bytes into the cache. A failed precommit preserves bytes.

Each volume charges every resident shared data page against 1/1024 of
managed RAM (minimum one page). Below 1/32 free RAM, even a smaller
nonempty cache must recycle a page on a miss. These thresholds reserve
headroom for journal transactions, other mounts and ordinary allocation.
A fault funds eviction by draining buffered writes, revoking a victim,
and publishing it through normal mapped sync before reuse. Busy victims
and retryable space errors allow another victim. If no page can be freed,
the fault reports exhaustion or a backing error. Dirty bytes remain pinned.
Indeterminate journal failures
use the existing volume fence. Content revision queries return EBUSY
during writable admission or while shared pages await retirement. The
shutdown path keeps the checkpoint writer through process retirement and
runs a final mapped-page drain after every userspace translation is
quiescent. This captures stores that raced the initial power preflight.

[Mapping syscall contract](syscalls.md#calls-60-and-61--memory-mappings) ·
[Mapped range synchronization](syscalls.md#call-74--synchronize-shared-file-mappings)

Exercise the installed workload with `just test shared-mappings SYSTEM ENROLLED OUTPUT`.
For the additional writeback failpoints and frame-lifetime checks, build with
`GULTALL_FILE_MAPPING_TESTS=1 GULTALL_EXT4_TESTS=1` and pass
`--instrumented`. The probe is compiled in the guest through the shipped
mlibc toolchain. The harness reboots the disposable disk without a guest
shutdown before verifying mapped bytes.

## Rolling commits and batched journal writes

The filesystem replaces per-transaction synchronous home checkpointing with a rolling
JBD2 journal and batched contiguous log submission (`Device::write_batch`
over virtio-blk indirect descriptor chains). On an empty ring (`start == 0`),
publication writes and flushes descriptor, payload, zeroed commit slot and
stopping block in batched requests, writes and flushes the commit record, and
then writes and flushes the JBD2 superblock start (three foreground flushes).
On a live ring, steady-state publication first writes and flushes the batched
payload blocks, zeroed commit slot and zeroed stopping block while the prior
stopping block remains all zeros on media, then writes and flushes the
descriptor, then writes and flushes the commit record (three steady-state
foreground flushes). This ordering ensures reused ring slots and sector cuts
cannot pair a newly written descriptor with stale payload bytes, while
recovery validates CRC32C checksums on stale-header candidates and fails
closed with zero mutations on corrupted commit or descriptor headers.
The volume worker checkpoints committed images oldest-first and advances
the journal tail in the background (paced at 60 ms below half the rolling
budget so active synchronous writers are not serialized behind every retired
transaction), retaining committed images in the volume overlay until
retirement. Clean drains (`Volume::power_flush`) checkpoint all committed
transactions and clear the ext4 recovery flag using the primary-superblock
backup protocol.
