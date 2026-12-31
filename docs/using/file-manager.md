# File Manager and permission editing

Open **File Manager** from Menu → Programs, search, or the shell. With no
argument it starts in the signed-in user's home. A directory operand opens
that folder. Back, Forward, Up, the address field, and the directory tree work
in the current window. Expand folders with the tree's plus and minus
controls. Click a folder name to open it. The tree highlights the
current folder and opens its ancestors as you navigate. Home,
Filesystem, and Data start at their corresponding VFS locations.
The toolbar provides Back, Forward and Up arrows beside the address
field. Press Enter to open a typed location. The arrow at the right
of the address field lists locations from this window's history.
Use File for New Window and New Folder, View to refresh or toggle
hidden files, and Go for navigation commands. **New Window** opens
another File Manager at the current folder. Find opens a directory in
its own File Manager window.

Right-click the desired entry for its actions. **Copy To** and **Move To**
take a destination folder. Ctrl+L selects the address, Ctrl+N opens another
window, and F2 renames the selection. Delete moves an item to Trash.
Shift+Delete asks for confirmation before permanently removing the
selection, including the contents of selected folders. File Manager holds
each selected item open during confirmation and counting. If another item
takes its place, File Manager reports that the entry changed and leaves the
replacement alone. Volumes without conditional removal support, including
some host shares, report an unsupported operation.

On ext4 volumes, File Manager lists Unix sockets, named pipes, character
devices and block devices. Opening them does nothing. You can delete them
individually or as part of a folder. Copying them is unsupported.

F5 refreshes,
Ctrl+H toggles hidden names, and the Menu key opens the selected row's
context menu. Copy includes hidden files and merges matching folders.
The estimate omits unsupported entries such as sockets and symbolic links. Same-volume
moves use rename. Across volumes, File Manager merges matching folders and
syncs each copied file before checking its identity and removing the source.
It removes empty source folders after their children. Skip and Skip All leave
unsupported entries and their containing folders at the source. A canceled
move can leave part of the tree on each disk.

## Open documents

Source and web files open in Editor with [syntax highlighting](../development/syntax-highlighting.md).
JSON and JSONC open in JSON Editor. Editor opens configuration files
(.ini, .conf, .cfg, .toml, .yaml, .yml), logs (.log) and data files
(.csv, .tsv, .xml) as plain text. Binary files with the .bin extension
open in Hex Editor. PNG files open in Image Viewer. To edit a PNG,
choose **Open With** and select **Paint**.

## Browse an archive

Double-click a ZIP, 7z, RAR, TAR, compressed TAR, CAB, ISO, LHA, CPIO or
AR file to browse it in the current tab. Archive folders are read-only.
Use **Up** at the archive root to return to its containing folder. The
path in the address field works inside File Manager. It does not mount
the archive as a filesystem.

Select files or folders and use **Archive → Extract Selected** (Ctrl+E).
Double-clicking an archived file also opens the destination picker.
**Extract All** (Ctrl+Shift+E) starts at the archive root even when
viewing a nested folder. Choose an existing destination folder. Matching
directories merge and existing files prompt for a decision.

File Manager skips links, special files, encrypted entries and unsafe
paths. Some compression methods are unsupported. File Manager keeps an
index of member names in memory and reuses it while you browse an unchanged
archive on filesystems that report content revisions.

The address bar shows progress. Press Esc in File Manager to cancel. Completed files and
directories remain in place if you cancel or a later file fails.

- **ext4** publishes each file atomically. File Manager decodes into a
  temporary file in the destination folder, verifies it, then renames it
  into place. Allow space for the entire new file, even for an overwrite.
- **FAT32, exFAT and host shares** use two passes. File Manager checks the
  selected data first, then reads the archive again to write the files
  directly. An interruption or write error can leave a partial file, even
  when replacing an existing one. Quarantined archives require ext4 to
  preserve the quarantine mark.

## File conflicts

Copy To, Move To, Paste and drag share the same conflict dialog. If a
regular file already exists, review both paths and choose **Skip**
(the default) to keep both files and continue, **Overwrite** to replace
the destination contents, or **Cancel** to stop the rest of this transfer.
If another job in the same File Manager process is still writing the file,
an approved overwrite waits for it to finish. You can cancel while waiting.
Jobs writing different files can run at the same time.
Escape and closing the conflict dialog cancel. Completed items remain in place.
**Apply this choice to all remaining conflicts** repeats Skip or Overwrite
for the current operation, including files inside copied folders. The next
operation starts with a fresh choice. Tab cycles through the three buttons
and checkbox. Space toggles the focused checkbox.

When a copy or move fails on an item, File Manager shows the reason and
both paths. **Skip** continues past that item, including its contents if
it is a folder. **Skip All** skips further errors in the same batch.
It leaves overwrite choices unchanged. **Abort**, Escape and closing the
dialog stop the batch. Completed changes and partial files may remain.
Skipping a failed move leaves the source in place.

### File operation progress

Copies, moves, extraction, deletion and Trash operations lasting about
two seconds appear in one progress window shared across File Manager.
You can keep browsing, switch tabs and start another operation in the
same window while work runs. A multi-item paste stays together as one
batch. When several batches are active, **Next job**
cycles through them. The title shows the selected job and its position.
**Cancel** stops that job and its queued items even when a dialog is open
in the originating browser. Other jobs continue.

The title and taskbar button show a percentage when the total is known.
The compact view estimates time left once it has enough information.
Select **More Details** for the current name, remaining items and size,
and speed when available. A folder copy counts files and folders.

Permanent deletion first counts the files and folders in the selection,
including when emptying Trash. The bar advances as entries are removed.
On native ext4, File Manager can remove up to 32 entries together,
even across subfolders. A folder is removed only after its contents. Cancel lets the current group finish. Entries already
removed stay deleted. Details show the current name, remaining count and deletion rate in
items per second. If a total is unavailable, a moving bar indicates
activity and the details show completed items.

Close or press Esc in the progress window to hide it. Click its taskbar
button to bring it back. Closing the originating File Manager during
a transfer minimizes it until its operations finish. Use **Cancel** to
stop the batch. Completed changes remain and an interrupted write can
leave a partial file. The progress window goes away when work ends.

The worker keeps source and destination identities pinned during a prompt.
It waits on a private futex for the window's decision. Cancellation wakes
the worker before join. Same-volume ext4 moves use conditional rename.
Other overwrites write through the checked destination handle, preserving
the existing file's permissions. Ordinary copy overwrites also affect hard links.
Copy-based moves refuse to overwrite a multiply linked destination and
report busy if another managed operation is writing the source. A
failed write can leave partial destination contents. A copy-based move
checks the destination after copying before conditionally removing the
source. Skipped or failed moves leave the source in place. A claimed Cut
offer must be prepared again to retry skipped or canceled items.

## File Open action

On M40e and later, open **File Associations** from Menu to view or edit a
file type's default and reset a legacy exception. Use `open PATH` from the
graphical Terminal. The Find **Open** button follows the same policy as
double-click. [Current association rules](../design/file-associations.md)

The original M39a extension policy follows.

Find, File Manager and future callers share the userspace policy in
`userspace/libraries/file_actions.rs`. Both file views target the row under the pointer
and use the same action ordering where applicable. Find retains **Edit**
and **Open Terminal Here**. Context menus group related actions and show
the commands' available shortcuts. **Open With** retains the absolute
counted path in an owned snapshot of the selection and candidates. Its
application list uses the shipped artwork for built-in handlers and a
generic icon for other descriptors. Press Escape, click the title bar's
close button, or choose Cancel to dismiss it. **Open Once** launches without writing a
preference. **Set as Default** launches the application and publishes the
choice. If publication fails, the chooser reports the save error.

The type key is the last suffix of a basename, matched case-insensitively.
The suffix must follow at least one preceding basename character. The key has 1–64 ASCII
alphanumeric or hyphen characters with alphanumeric endpoints. Launcher
descriptors opt into file handling with a `file_types` array of those
extension keys. An opted-in application remains available as a manually
chosen handler for other types. An unknown extension is offered the
chooser unless exactly one descriptor registers it or the user saved a
default. Files without a key accept one-time choices. M40e adds MIME type associations and retains the existing extension
preferences. Content signature probing remains future work.

System defaults select the exact shipped descriptors for Editor, Image
Viewer, Font Viewer and JSON Editor. A user override takes priority. It is
a JSONC document `~/etc/file-association-<extension>.jsonc` with a
`handler` string naming the absolute descriptor path. An unavailable
default or a malformed preference opens the chooser. Multiple registrations
for a new type also open the chooser. The chooser sorts by display name and
then descriptor path. Separate per-type files let independent concurrent
writes complete without losing preferences for other types. Same-type
publication uses the last successful choice. The application receives
its configured arguments followed by the literal absolute VFS operand,
with ordinary session identity and lookup rights. The compositor retains
its existing window and input contracts.

## Properties

Edit prompts, Open With, and Properties have their own compositor-owned
title bars. Drag the title bar to move a dialog or click its Close button
to dismiss it. The parent belongs to the same window group and stays
blocked while its dialog is open.

**General** shows type, location, size, timestamps, and owner. The owner
is resolved by UUID using the signed-in session's read-only account lookup,
including files owned by other accounts and retired accounts. System-owned
inodes show System. A dangling owner UUID has no registered name. Dates are
shown in UTC. Existing native timestamps are preserved, new ext4 inodes
initialize all three, and file data changes and directory entry changes record
modification times in the same transaction. Successful native regular-file
reads update access time on writable ext4 when it predates modification or
is at least a day old. This update is best effort. Legacy unset fields and
backends without a timestamp display Unavailable.

Ownership changes are scheduled for M42a. **Permissions** presents owner
and everyone rights and a table of named allow and deny rules. Add Tag accepts
an exact active tag name. Since M42c, Add User accepts a local account name.
Rules store typed UUIDs, so a reused tag name cannot redirect existing rights.
See the M42c ACL contract.
Historical labels include a retired marker and ordinal. Folder properties
can edit the access ACL and the independent defaults for new files and folders.
Apply updates the selected policy only. Closing discards unapplied edits. The access policy sends a
delta through the native atomic merge, so changes to untouched fields can
survive edits by another client. Default-policy replacement and runtime
authorization follow the existing M33 rules. Each request authorizes and
acts on the native object selected by pathname at the time of the call.

**Change Icon** offers a folder image, the shipped gallery, or **Use
Default**. The folder and selected image resolve through the VFS. A local
selection names a single direct regular child. Both the manifest and final
image component use one atomic no-follow regular open. Global IDs are
lowercase ASCII with a leading letter, digits and internal hyphens, and
resolve exactly to `/usr/icons/<id>.png`. The initial gallery ships
`folder`, `text-file`, and `program`. The writer reads the latest
manifest it can access, changes only the value of its `icon` field, and
publishes a complete JSON document using same-directory VFS replacement.
When replacing an existing manifest, the writer keeps both the opened manifest
handle and the privately staged owner-only replacement handle pinned through
publication, and publishes with conditional `fs_rename` v2
(`FS_RENAME_MATCH_SOURCE | FS_RENAME_MATCH_DEST | FS_RENAME_PRESERVE_DEST_ACL`)
so staged bytes are never readable by other accounts, any staging or destination
replacement fails with `ESTALE`, owner mismatch fails with `EACCES`, and the
destination's current effective native ACL is atomically preserved inside the
rename transaction. Creating a previously absent manifest uses
`FS_RENAME_MATCH_SOURCE | FS_RENAME_NO_REPLACE` so a concurrent creation fails
with `EEXIST` and a replaced staging entry fails with `ESTALE`. Staging creation
uses Call 27 with `FS_CREATE | FS_STAGE` so the kernel enforces writable ext4
admission on the exact parent directory used for creation under ordinary
mutation/search authority (without requiring `FS_METADATA` on the directory)
and rejects unsupported mounts such as virtio-fs with `EOPNOTSUPP` before
creating any directory entry. Rollback ownership is established immediately upon
exclusive creation and uses zero-path handle-pinned conditional `fs_remove` v3
so any failure (including before `fs_stat` acquires identity or after the
containing directory is renamed) unlinks only the created staging entry from
its pinned parent directory inode and leaves independently created entries
intact. Unfamiliar fields keep their semantic values. JSONC comments and formatting
can change on save. Independently edited whole manifests follow ordinary
last-writer behavior.

Each File Manager owns directory snapshots, navigation history, selection,
and caches. Directory loading is independent of file operations. Each
batch owns its worker, queue, conflict choices and progress. A separate worker
reads and decodes artwork for visible rows after names are displayed. Icons are limited to 4 MiB
encoded and 2048 pixels per side before canvas allocation and retained as
32-pixel List and 48-pixel Icons thumbnails. Directory listings and history grow fallibly. Global
thumbnails and failed lookups are shared across rows in the same window.
Fallback tries the stock PNG once per window, followed by a built-in glyph.
Generation checks discard stale local icon results after navigation.

From M47e, PDF and common image extensions use the corresponding viewer
artwork. PNG files get a first-frame preview. The worker uses the user's
read and metadata rights and rejects a final symlink. It holds the original
file through a second lookup and compares the listing inode, filesystem
identity, length and, on native filesystems, the content revision. Failures
leave ordinary file artwork in place. A directory notification invalidates
thumbnails even when a replacement reuses a name and inode. Refresh reloads
previews after in-place edits. No document handler starts during browsing.

Workers transfer an owned result with release/acquire publication.
The worker estimates totals separately from the checked copy and publishes
a bounded snapshot of the current item and counters. A failed estimate
does not prevent a transfer. The progress window uses the managed
`WINDOW_MINIMIZE` request (58, zero arguments and empty body) to minimize
its own top-level window. Owned dialogs cannot minimize their parent.
At teardown the application cancels outstanding work, joins each worker
and releases its mapping after the current admitted VFS call returns. There is no compositor or
kernel execution lock around these operations.

Call 27 adds the compatible `FS_REGULAR | FS_NOFOLLOW` combination for
existing regular files and `FS_STAGE` (128, combined with `FS_CREATE`) for
staging admission on writable ext4 under ordinary parent mutation/search
authority without requiring `FS_METADATA`. The kernel checks the final inode and grants
rights on the same retained location, which avoids a separate metadata
probe followed by a raceable open. Call 31 adds version 3, returning a
64-byte record that appends signed Unix UTC creation, modification, and
access timestamps (`INT64_MIN` when absent) to version 2. Call 34 adds
version 2 (56-byte descriptor with expected `(instance, inode)`) and version 3
(48-byte descriptor carrying an open filesystem handle whose in-memory
`(instance, inode)` is pinned and matched without requiring `FS_METADATA` or
disk I/O, and which when given `path == 0, path_bytes == 0` unlinks the
handle's own entry directly from its pinned parent directory inode even if the
containing directory was renamed), checked atomically under the parent mutation
lock (`ESTALE` on
mismatch, `EBADF` for invalid/non-filesystem handles on v3, `EOPNOTSUPP` on
virtio-fs); cross-volume moves keep the copied input handle open through
conditional removal so ext4 cannot reclaim and reuse the inode number in the
interim. Call 46 adds `FS_RENAME_NO_REPLACE` (v1 and v2) and version 2 (88
bytes, with `expected_source_instance`, `expected_source_inode`,
`expected_dest_instance`, `expected_dest_inode`, `FS_RENAME_MATCH_SOURCE`,
`FS_RENAME_MATCH_DEST`, and `FS_RENAME_PRESERVE_DEST_ACL`) so manifest
publication atomically binds source and destination identity and preserves the
destination's current effective native ACL inside the ext4 rename transaction
(`ENOENT` on missing source, `ESTALE` on identity mismatch or missing
destination, `EACCES` on owner/ACL-edit denial, `EEXIST` on `NO_REPLACE`
collision, `EOPNOTSUPP` for any version-2 descriptor or nonzero flag on
virtio-fs, and a no-op before ACL-preservation authorization when source and
destination resolve to the same inode). The living syscall reference and both
wrapper libraries describe these additions and the guest ACL probe checks
regular files, symlinks, directories, stat v1–3, ramfs append/write timestamps,
pinned-handle conditional removal v2 and v3 on ext4 and ramfs, conditional rename
with private staging, concurrent ACL tightening, missing source, same-inode
no-op, distinct-owner denial, destination replacement, staging-entry
replacement on commit and rollback, and virtio-fs rejection without leaking
staging entries.
The remaining calls keep their documented layouts and semantics.

[Call 27 filesystem reference](../architecture/syscalls.md#filesystem-calls-2736-m9c) ·
[M33 file authority](../design/file-authority.md#file-authority) ·
[Launcher descriptor format](../development/launcher.md#register-a-program)
