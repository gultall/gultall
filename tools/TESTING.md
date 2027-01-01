# Running Gultall regression tests

Run `just test` from the repository root for the Rust core and Python host
tests. These tests run without a guest image, a top-level qualification
archive or private firmware. The optional ignored Fedora trackpad replay
uses a user-supplied capture. The default suite uses synthetic reports.

Keep reusable guest inputs under `tools/fixtures/` and generate disposable
images, logs and screenshots under `build/`. Give each guest run a fresh
output directory.

## Choosing a build

Run `just test --list` to discover suites. `python3 tools/test.py` accepts
the same arguments. Both start from the repository root and make the
build tools and test helpers available to the selected scenario.

- `just test network-activity build/gultall-system.img build/network-activity`
  boots two disposable installed copies under TCG. With no NIC and with
  QEMU user networking it checks the tray, window, menu stability, report
  and numeric ping. It drops carrier after probing the user-mode gateway,
  logs out with the window open and checks the next login.
  Pass `--mode none` or `--mode user` to run just one case.
- `just test desktop`, `applications`, `storage`, `userspace` and `hardware`
  group focused host checks. Hardware checks here use simulated inputs.
- `just test fmt` and `just test lint` run formatting and compiler checks.
- `just test kernel` runs the QEMU kernel matrix. A workflow with the same
  name as a scenario runs its standard sequence without arguments.
  Pass scenario options to run the underlying Python check directly.
- `PYTHONPATH=tools:. python3 tests/applications/check_usb_file_moves.py build/gultall-system.img`
  moves a mixed folder between two disposable ext4 USB disks under TCG.
  It checks interrupted and completed images with e2fsck and verifies the
  copied bytes and skipped entries with debugfs.
- `just test file-progress` uses QEMU software emulation and a copy of the
  live system image to check launch forwarding, a sibling browser during a
  modal conflict, Skip and Skip All inside a mixed folder, overlapping batches in one and two browsers, recursive
  deletion progress, replacement of a confirmed target, taskbar restore,
  completion while hidden and cancellation during Rename. A second boot checks
  relative paths, progress during an early dialog and simultaneous writes
  to one destination. Run `just build` first.
- `just test linux-ext4-and-labels --writeback --accel tcg --output build/removable-writeback`
  boots a disposable recovery system, copies 4 MiB plus a short tail on a
  simulated Linux-formatted USB volume and counts flushes through unmount.
  It then checks the filesystem and compares the saved bytes with the source.
- `just test archives` exercises File Manager on a copy of the live image.
  Add `--volume fat32` or `--volume exfat` for a hotplugged USB disk, or
  `--volume share` for a temporary export using virtiofsd. The slower
  `--volume large` scenario uses resize2fs to expand the copy's data
  partition to 768 MiB and checks every byte of a 513 MiB extracted file.
- `just test shutdown` and `just test symlinks` exercise a live system disk.
  Pass `--image PATH --output NEW_DIRECTORY` for a specific run. Use
  `--legacy` only with the original pre-session images.

Each scenario has its own hardware and image prerequisites. Running all
scenarios unattended is inappropriate for tests that need physical devices.

Use a [test image](../docs/getting-started/building.md#select-a-build-profile)
for `rust-std`, `static-libc`, `posix-libc`, `commands`, `text-tools` and
`user-manager`. They execute programs from `/tests`. Some scenarios also need
an installed data partition. Use `just test profiles` to inspect all three
previously built disks, or supply paths with `--system`,
`--test` and `--fixture`. The check reads disposable partition copies.

Guest checks derive the expected label from the current checkout and UTC date.
Save `build/version.jsonc` alongside any disk you keep across builds. Set
`GULTALL_VERSION_CONFIG` to that saved file when testing after the date or
checkout changes, or with an image from another checkout.

## Guest checks

These commands use QEMU software emulation. The USB-C test also needs
`iasl` on PATH. It exercises a synthetic nested firmware callback, checks
that the mailbox stays unchanged, and verifies AC sampling, power-button
delivery and shutdown. It cannot establish compatibility with a physical EC.

```sh
just build-system
python3 tools/test.py usb-boot-klog --image build/gultall-system.img --output build/klog --accel tcg
python3 tools/test.py acpi-ubtc --image build/gultall-system.img --output build/ubtc --accel tcg
```

To check a flashable image on a directly attached emulated USB drive,
use a fresh output directory. The guest boots a copy of the stock disk,
writes a file through Terminal, shuts down and verifies it on the next boot.

```sh
just test usb-boot --direct-only --image build/gultall-system.img --output build/usb-direct --accel tcg
```

To check USB fault isolation, use disposable copies of a stock system disk.
The first scenario throttles boot writes, mounts a UAS disk and exercises
USB input during the delay. It then forces a second write to time out and checks that
the controller can enumerate another mouse. The second scenario times out
a boot read and checks that another command can write after BOT reset.
The cold boot case connects the external disk behind a hub before power-on
and copies a file to the boot drive. Use a fresh directory for each run.
The slow scan case throttles a second disk and checks that mouse reports
arrive between reads of its partition table, before disk publication.
The two timeout tests deliberately fail disk I/O and can take several
minutes under TCG.

```sh
just test usb-progress --image build/gultall-system.img --output build/usb-progress --accel tcg
just test usb-progress --slow-scan --image build/gultall-system.img --output build/usb-scan --accel tcg
just test usb-progress --cold --image build/gultall-system.img --output build/usb-cold --accel tcg
just test usb-progress --read-reset --image build/gultall-system.img --output build/usb-reset --accel tcg
```

To test controller lock release during a hub control request, use the
disposable recovery image created by the UAS test. The delayed hub case
requires the console shell. It verifies a cold read from another disk
finishes before the hub times out and verifies both disks again after
the late reply window.

```sh
just test usb-uas --image build/gultall-system.img --output build/usb-uas --accel tcg
just test usb-hubs --case delayed-hub --image build/usb-uas/recovery.img --output build/usb-delay --accel tcg
```

The recovery test requires a split image with the power request probe.
The harness substitutes invalid ext4 content while retaining the intended
disk and partition identities. It checks command authorization, reboot,
shutdown and the final data disk digest.

```sh
GULTALL_AUTHORITY_POWER_PROBE=1 python3 tools/gultall.py build --system \
    --system-image build/recovery-system.img --split-data build/recovery-data.img
just test battery-recovery build/recovery-system.img build/recovery-data.img build/recovery --accel tcg
```

The separate `just test battery-power` test requires KVM and an image built
with `GULTALL_PLATFORM_S5_TESTS=1`. Use `just test kernel` for the one- and
four-CPU kernel regression suite.

## Other standalone scenarios

Use `just test NAME --help` for the required images,
accounts, probes and host tools. These are individual scenarios with
different prerequisites. They are outside the default host suite.

| Name | Coverage |
|---|---|
| `session-keyboard` | PS/2 input, resynchronization and greeter recovery |
| `runas-owner-tools` | Owner commands, audit records and paging through a pipe |
| `folder-actions` | Native folder actions |
| `icons-storage` | Trash directory provisioning and permissions |
| `static-libc`, `posix-libc` | Hosted C, thread-local storage and POSIX behavior |
| `commands`, `text-tools` | Command output, exit status, manuals and interactive input |
| `owner-ownership` | File Manager ownership transfer and access controls |
| `hypervisors` | Power behavior across virtual machine profiles |
| `pdf-viewer` | PDF viewing, damaged files and zoom |
| `desktop-files` | Session preferences, screen saver and locking |
| `tabs` | Window behavior across desktop applications |
| `previews` | Taskbar previews and window selection |

### Hosted native windows

Run `just test window-policy` for compositor group, modal and slot-reuse
checks. With an unmodified system image built from the current tree, run
`just test native-ui build/gultall-system.img build/native-windows --accel tcg --windows`
to compile the bundled windows example inside the guest and exercise the
shared pump, floating toolbox, focus and stale-handle handling. Run the same
command without `--windows` in a fresh output directory for the v1 examples
and terminal dialogs.

### App Studio workspace

Run `PYTHONPATH=.:tools python3 tests/applications/check_studio_workflow.py build/gultall-system.img build/studio-appearance --appearance --accel tcg`
on a freshly built standard image. It edits a form font and background,
renames a tab, puts a button on the second page and checks both F5 and a
standalone build. Use a fresh output directory for each run.

Run `qjs tests/applications/fixtures/workspace.mjs /usr/share/gultall` in
the guest after copying the fixture there. A host quickjs build can run the
same command with the absolute path to the bootstrapped toolkit in place of
/usr/share/gultall. It checks multi-form editing, source preservation,
conflicting saves, rollback and removal with an in-memory filesystem.

In the graphical guest, open App Studio and choose New. Add a form and
a unit, edit the unit, save, close and reopen. Verify both forms and the
edited module. Select Form1, drag a button onto it and double-click the
button. Toggle F12, cycle tabs with Ctrl+Tab and check the handler and
selection persist. Cancel a dirty tab close, then test save and discard.
Open another project in a second App Studio instance. Verify independent
task switching, minimize and close. At 800×600 and a larger size, resize
and collapse panes, scroll an oversized design and drag controls. Check hit
testing, focus and pane bounds after reopening at the smaller size.
Remove the extra form and unit,
save and reopen. Verify the original form and handler remain.

### App Studio forms

Run `PYTHONPATH=.:tools python3 tests/applications/check_studio_forms.py build/gultall-system.img build/studio-forms --accel tcg`.
This stages only the application module in a disposable user's home.
It checks modal focus, nested Escape, native results, async dispatch,
unrelated keyboard input, refresh isolation, close veto and shutdown.

Pass `--palette` with a fresh output directory to exercise the Standard and
Containers families, native font sizing, repeated layouts at tiny and large
sizes, window resize, selection, keyboard traversal, scrolling and grouping.
The fixture also delivers adjacent events through a second form's listener
to check tab and capture changes without an intervening paint. It verifies
graphics lifetime across siblings, text hit testing against native widths,
hidden radio membership and wheel delivery over an open combo list.

### App Studio Canvas

Run `just test native-ui build/gultall-system.img build/canvas --accel tcg --canvas`
to compile the TypeScript Canvas example in the guest, compare clipped pixels
through a cover, reveal and resize, drag outside the control, then activate
the public Button by keyboard. The program checks stale paint and detached
control errors before the shell records success.

### App Studio desktop services

Run `PYTHONPATH=.:tools python3 tests/applications/check_studio_services.py build/gultall-system.img build/studio-services --accel tcg`
for UTF-8 text, I/O failures, layered settings, development reset, separate
home directories, independent UUIDs, a moved script and fitted window
restoration. This uses two HOME paths in one account and a fixture manifest
identity in the restarted script. The window-policy suite also checks
pre-publication placement and extreme saved dimensions.

### USB ownership recovery

Run `PYTHONPATH=.:tools python3 tests/storage/check_reclaim.py build/gultall-system.img build/reclaim-usb`
with a fresh output directory. This boots a disposable image in QEMU TCG,
attaches USB ext4 media with a UID 1000 private root and a foreign project, opens Properties,
tests Administrator chmod and recursive chown with shell-completed paths, sibling isolation,
single-file ownership transfers, permission edits and primary data rejection.

### App Studio packages and debugging

Run `PYTHONPATH=.:tools python3 tests/applications/check_studio_debugger.py build/gultall-system.img build/studio-debugger-ui --accel tcg`
to open a .studio project by double-clicking it in File Manager and exercise
F9, F5, edits while stopped, Immediate, stepping, exceptions and
restart in the installed IDE. The test adds a TypeScript input to the data
partition on a disposable copy. See the [editor guide](../docs/development/studio-editor.md#debugging)
for the corresponding hardware trial.

Use separate guest runs for the runtime and the development tools. On the
[package](../docs/development/studio-packages.md) target the driver removes
the compiler and standalone interpreter from a disposable copy. The
[debugger](../docs/development/typescript.md#debug-sessions) needs both.

```sh
just test interpreters --only rad --accel tcg --output build/rad-run
just test interpreters --only package-ui --only packages --accel tcg --output build/studio-packages
just test interpreters --only debugger --accel tcg --output build/studio-debugger
```

## Virtio-net

Run `just build` and then `just test network --output build/net-run` to exercise
the production image under Q35 with four virtual CPUs, TCG and 2 GiB of RAM.
Use a fresh directory. Each case copies the disk and boots the ordinary live
desktop. The test launches Terminal, runs the installed shell and saves
`/sys/network`, ping output and exit statuses in the guest home directory.
The harness checks these files in snapshots of the data volume. It also saves
the final terminal screen, serial log and peer observations. The peer uses a
private Unix datagram socket. No TAP device or network privileges are needed.

Select individual cases with repeatable `--mode dual`, `--mode v4`,
`--mode slaac`, `--mode managed`, `--mode local`, `--mode none`, `--mode access`,
`--mode unknown`, `--mode late-servers` or `--mode late-other`.
The late-servers peer waits for the fifth DISCOVER and Solicit, then
offers a ten-second lease in each family. Both discovery exchanges have
already taken longer than ten seconds. The peer grants longer leases
for the ping checks. The late-other peer waits for fallback DHCPv6
before advertising SLAAC with the other-configuration flag. It answers
the Information-request and checks the reported DNS server.
Pass `--accel kvm` on hosts with KVM access. The Ethernet peer checks outgoing
checksums and destinations, answers ARP and Neighbor Solicitation, supplies
the selected configuration, duplicates replies and sends independent echo
challenges. Dual stack also exercises simultaneous callers, lost replies,
Ctrl+C, router withdrawal and IPv4 conflict. The `none` case omits the NIC.
The `access` case offers ACCESS_PLATFORM and requires the driver to decline
the NIC. The `unknown` case disables STATUS and exercises link-local echo.
The IPv4 case delays a response beyond a second to check probe spacing.
The host tests include split-ring ownership, wrapping indices, malformed
completions and launcher options.

Run `just test network-authority --output build/net-authority --accel kvm`
after building the image. This test installs a native probe in a disposable
root volume. The guest first calls both families directly and through
children, grandchildren and the installed ping command. The peer checks
the number and destinations of requests. Sixteen children then compete
for twelve session slots while the peer withholds replies to a selected
sequence. The guest checks for four immediate resource errors, twelve
timeouts and successful probes after capacity returns. It repeats the
permission comparison through authenticated Administrator delegation and
logs out during ARP resolution.

Use `just test network-authority --outside --output build/net-outside --accel kvm`
for an independent installed-mode boot. This copy runs the probe in the
greeter and crash service roles. Both must return a marker only after
both families fail with EACCES. Neither test modifies the original image.
Run these cases serially because they compile different versions of the
same probe. Omit `--accel kvm` for software emulation.

`cargo test -p gultall-core --test network` runs the kernel protocols
and mailbox against a fake clock, task and frame transport. It forces
TX backpressure before logout, cancellation, timeout and device failure.
The synchronous worker completes before the waiter registers. The test
checks for one wake claim and an empty queue, including after a duplicate
reply. This checks ordering independently of the guest scheduler.

### M49a test evidence

On QEMU 11.1.4 with KVM and an AMD Ryzen AI 9 HX PRO 370, all ten
network profiles passed with Q35, four vCPUs and 2 GiB. Both clients
bound leases when servers answered on the fifth discovery attempt.
A late O-only router advertisement prompted an Information-request
and the guest reported 2001:db8:1::42 as its DNS server. The dual-stack
fixture assigned 192.0.2.37/24 and a SLAAC address in 2001:db8:1::/64.
The managed case assigned 2001:db8:1::37 via DHCPv6. The independent
peer verified echo in both directions. The authority tests passed with
the same VM configuration. The activity suite used 1 GiB and four vCPUs.
It observed three replies from 10.0.2.2, carrier loss and a fresh tray
client after login. The no-NIC case showed an empty report.

These runs did not inject a device reset timeout, resource allocation
failure, an interrupt at each park boundary or sustained RX during disk
I/O. Forced TX backpressure during logout was tested on the host.
