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

- `just test desktop`, `applications`, `storage`, `userspace` and `hardware`
  group focused host checks. Hardware checks here use simulated inputs.
- `just test fmt` and `just test lint` run formatting and compiler checks.
- `just test kernel` runs the QEMU kernel matrix. A workflow with the same
  name as a scenario runs its standard sequence without arguments.
  Pass scenario options to run the underlying Python check directly.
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

The expected splash label and kernel release come from the host's
`config/version.jsonc`. For an image from another checkout, set
`GULTALL_VERSION_CONFIG` to the original version file for that image.
Use a milestone label such as `Milestone 48a` for release checks. The
builder derives a numeric release only for labels in this format.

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
