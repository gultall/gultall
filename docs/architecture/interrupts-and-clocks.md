# Keyboard interrupts and clocks

See the [ThinkPad profiles](../getting-started/thinkpads.md) for tested firmware.

## Keyboard and interrupts

FADT's 8042-present boot flag normally authorizes ports 0x60/0x64. The first
physical R2 boot exposed an actual firmware contradiction: captured FADT revision
6, OEM `LENOVO`, table `TP-N3T  `, OEM revision `0x1550` (N3TET55W 1.55), length
276 sets only the legacy-devices bit, while its DSDT KBD device declares _CID
PNP0303 and static _CRS ports 0x60/0x64, IRQ1. A narrowly matched firmware quirk
permits discovery for exactly that table identity/flags; unknown absent-bit
firmware remains unsupported. Controller interface/ACK initialization still must
succeed. A captured FADT fixture tests this fallback and rejects altered firmware
identities. This is explicit firmware compatibility policy, not a generic AML
interpreter or a byte-pattern discovery claim. Future firmware requires evidence
or namespace discovery rather than broadening the match without validation.
The already validated MADT supplies IOAPIC resources and ISA IRQ1 overrides.
Discovery validates the selected aperture, GSI range, polarity/trigger encodings
and indirect-register extent, then masks the route. Vector 66 belongs to i8042;
virtio allocations start at 67. PICs remain masked. IOAPIC selector/data accesses
serialize under the route lock; IRQ destination is the existing CPU0 xAPIC ID.
This is one physical controller, not a keyboard population ceiling.

BSP initialization disables both ports, drains bounded stale data, reads config,
sets ignore-keylock, disables translation and IRQs, and tests the keyboard port.
It enables the port and waits for the keyboard to acknowledge F5 (restore
defaults and disable scanning). The driver uses the default scan set 2.
On the translated keyboard path Linux's atkbd also skips explicit scan-set
selection. The ThinkPad intermittently times out waiting for the parameter
ACK in that F0 02 exchange. Activation enables controller translation before
issuing F4 and requires its ACK before publishing the worker and unmasking
the route. This policy applies to Gultall's supported translated keyboards.
[Linux atkbd](https://github.com/torvalds/linux/blob/v6.12/drivers/input/keyboard/atkbd.c#L823-L841) · KEYBOARD-005
Command writes/replies have bounded waits, ACK checks and up to three RESEND
attempts. Stale boot scan bytes are ignored while awaiting keyboard ACKs, with
a bound on total polling. Controller configuration is written while scanning
is disabled; enabling scanning is the final command, and capture is primed after
route unmask so an earlier masked edge cannot strand a byte. No controller/keyboard self-reset is imposed on laptop firmware.
AUX remains disabled until M20; even AUX-tagged error bytes never enter keyboard
state. Runtime LED commands are serialized by the same permanent worker;
only IRQ capture reads the data port after activation. Translation
produces set-1 wire bytes; the pure core decoder maps them to existing EV_KEY
codes, including E0 arrows/right modifiers, Print Screen fake-shift filtering,
and momentary Pause. Userspace retains US ASCII, lock, character and line policy.
Typematic makes become value 2; real releases become value 0.

Activation funds Source, Device, namespace membership and worker before enabling
scanning/IRQs and unmasking the route. Source/device/task allocation failure
releases private owners; namespace/start failures discard the unpublished worker
and remove registration with the route masked. Successful publication pins one
permanent controller worker/source until reboot. It registers the ordinary
`/devices/keyboard-i8042` node, discovered by unchanged init capability enumeration
and bound through the existing default seat. Shell/echo get existing explicit
consumption grants. No kernel text translation or demonstration-only reader exists.

The IRQ drains at most 64 bytes into a pre-funded 64-byte capture FIFO and wakes
one worker. This bounded transport policy limits IRQ latency/storage, not readers,
files or sources. Capture lock protects FIFO/failure/task publication; no memory
allocation, user copy or subscription traversal occurs in IRQ. Worker decoding
and Source::report run preemptibly. Existing parking/wakeup arbitration prevents
empty-check races. Error/overflow masks the route, retires the source, detaches
seat state, wakes readers, unregisters the node and parks the permanent worker.
No fabricated all-up state is passed off as recovered hardware state. Recovery
requires reboot; physical hotplug and AUX/TrackPoint commands belong to M20.
Silent upstream loss remains an observed-state limitation as with virtio.

## Shared monotonic clock

ACPI PM is preferred to HPET when its FADT resource is usable. Its one platform
counter supplies a shared epoch without comparing independent CPU counters.
The backend supports system-I/O GAS/legacy ports, 24/32-bit widths and the ACPI
3,579,545 Hz rate. Unsupported GAS spaces/widths and out-of-range addresses are
rejected; a nonzero extended GAS takes precedence. Registration checks progress.
Three ordered reads mitigate non-atomic chipset samples, with bounded retries.
Only the counter/extension state is serialized under a short IRQ-safe lock;
unrelated kernel work is not serialized. Conversion uses checked wide arithmetic.

`Counter` extends modulo ticks from a boot sample. Sampling must occur more often
than half a counter period: 2.34 seconds for 24 bits (approximately 600 seconds
for 32 bits). The existing ~10ms periodic local APIC interrupts sample it on all
online CPUs, including idle CPUs; BSP startup-wait polling covers AP bring-up.
Current S0 HLT idle is supported; suspend and arbitrary debugger/firmware stalls
longer than this bound are not. Those require a persistent reference/reseeding
protocol before power management is extended. A detected backwards/overlarge
extension failure permanently latches source failure; no backend switch changes
the established wall/deadline epoch. Under the M40d BOOT-004 correction,
exhausted triple-read retries return a transient error for that call without
permanently latching source failure. Multiple unobserved complete wraps cannot
be detected from this hardware alone. This is an explicit maintenance invariant.

HPET remains a fallback when PM registration is unsupported; TSC remains CPU-local
and is never advertised as shared merely because rate calibration succeeds.
Physical validation must qualify the selected source, not infer reliability from
Linux. Existing RTC anchoring and America/Denver conversion consume the new
shared elapsed clock unchanged. No syscall/descriptor/right/error/layout changes
occur: calls 29/37/38–44 and both C/Rust libraries were checked against
SYSCALLS.md. Its backend/clock-selection notes are updated; no wrapper edits are
needed for these implementation-only backends.

References: [ACPI fixed hardware timer](https://uefi.org/specs/ACPI/6.5/04_ACPI_Hardware_Specification.html),
[FADT](https://uefi.org/specs/ACPI/6.5/05_ACPI_Software_Programming_Model.html#fixed-acpi-description-table-fadt),
and primary [Linux controller definitions](https://github.com/torvalds/linux/blob/master/include/linux/i8042.h)
were consulted for register semantics; no external driver code was incorporated.
