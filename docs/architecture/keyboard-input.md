# Userspace keyboard line input and synchronization

M12a supersedes the bootstrap/startup integration below: userspace init selects
services from `/etc/init`, process entry uses the version-2 startup ABI, and the
reader selects the first discovered supported source when no explicit source is
requested. See M12a contracts. Reader-owned translation,
loss recovery and discard-through-Enter remain unchanged. Short completed lines
and diagnostics now use one bounded console transfer via allocation-free buffering;
long lines retain chunked output without a length cap. The console syscall and
both native wrapper contracts are unchanged.

## Integration and source selection

`/bin/keyboard` is a freestanding C ELF, seeded into ordinary ramfs by the common
build inventory. The M10 VFS loader and unchanged 40-byte startup record carry the
bootstrap-selected source ID as the u64 workload argument. Bootstrap selects the
first successfully activated, connected source (zero for absence). This is an
explicit temporary direct-source policy before M12d seats and M12a init/spawn.

The program enumerates `/devices`, queries INPUT_INFO/CAPS on device opens and
retains only its selected source. It counts supported, connected, openable
keyboards, prints that count, prints the selected pathname and stable source ID,
and reports an error if none exist or the selected source is absent. Names are
boot-local discovery names, not identity. It never silently switches source.
Enumeration/name storage grows fallibly on ERANGE without a name or device-count
ceiling; discovery failure is diagnosed separately from successful empty discovery.
Candidate handles, enumeration backing and directory handle are cleaned up.

Normal boot omits A/B/C. The finite C/Rust filesystem and IPC/shared-synchronization
workloads remain; they complete independently while keyboard reads block. A/B/C
remain built and run in inherited opt-in qualification, preserving regression
coverage without continuously obscuring normal keyboard output.

## Consumer contract

One process continuation exclusively owns its open, held-key bitmap, lock toggles,
report accumulator and line storage. Independent readers open separate queues;
no seat aggregation or global input lock is added. All device operations use the
existing READ|METADATA file handle and ordinary file/ioctl wrappers.

Initial INPUT_SYNC installs only successful observed state. Snapshot-held keys
are not replayed. EAGAIN ignores failed outputs and retries with PAUSE; the retry
is preemptible and no yield syscall exists. ENODEV or unexpected errors terminate
with diagnostics and cleanup. Silent virtio transport loss can leave observed
state stale: this consumer does not claim authoritative physical synchronization.

Single-record reads explicitly exercise split-report assembly. Report backing is
fallibly provisioned from the advertised source capacity with checked arithmetic.
A report has no editing or echo effects until SYN_REPORT arrives and validation
succeeds: source, sequence continuity, timestamp monotonicity, type/code/value,
flags and transition modifier coherence are checked. Complete reports update
reader-local held state in order. Unfinished reports and lines are discarded on
known loss, malformed framing or removal.

EOVERFLOW discards pending report/text and requires successful resynchronization.
An active allocation-failure discard obligation survives both loss and malformed-
report recovery, including repeated recovery. Only a subsequently observed Enter
ends it; an Enter lost before synchronization cannot satisfy that boundary.
The new snapshot installs held keys and resets Caps/Num off; diagnostics state
both the loss and toggle reset. This cannot recover missed lock-toggle history.
Device disappearance is terminal, wakes blocking reads and closes the reader;
there is no automatic source replacement or reconnect polling.

## US ASCII layout and line ownership

Letters use Shift XOR Caps; number-row and punctuation keys use US shifted
characters. Space, Enter/keypad Enter and Backspace are supported. Ctrl/Alt/Meta
combinations emit no text. Num enables keypad digits/decimal; keypad arithmetic
operators print independently of Num. Function/navigation/compose keys are ignored.
No cursor editor, escape sequences or generated repeat timer is implemented.

Caps and Num start off and toggle only on a fresh observed down. Snapshot-held
locks must be released before another down toggles them. Releases, duplicate
downs and explicit repeats never toggle locks. Printable/editing actions use
fresh downs or explicit repeats of held keys. Backspace removes one ASCII byte,
including safely doing nothing at empty. These policies live only in userspace.

Eagerly committed private page mappings fund line storage, initially 4096 bytes.
Geometric growth checks overflow, allocates replacement, copies the initialized
prefix and releases the exact old region. No fixed line-length ceiling exists.
Failure retains the old allocation, discards the partial line and suppresses text
through Enter while continuing key/modifier tracking. That Enter emits no
truncated line; subsequent input reuses backing and can retry growth. Initial
storage failure exits cleanly. Known loss still resynchronizes during discard.

Enter writes only completed lines plus newline, including empty lines, through
console_write. The caller loops over successful prefixes (at most 256 bytes per
call); output error/zero progress ends processing without duplicating accepted
bytes. Existing SMP console interleaving is preserved; a complete long line is
not promised to be atomic with other writers. Diagnostics can appear before
Enter, but typed line contents cannot. Normal exits close handles and release
all owned mappings; cancellation reclaims them through ordinary process retirement.
