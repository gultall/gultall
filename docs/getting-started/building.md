# Build a live disk

For a new Linux installation, start with the [Fedora and Ubuntu walkthrough](linux.md). It covers the package lists, Rust toolchain, font generator and KVM setup.

Run commands from the repository root on an x86-64 Linux host. If you already have a system image, skip to the platform guides below.

## Prepare the host

- Install Git, rustup, `just`, Python 3 and Pillow 12.3.0 with FreeType 2.14.3. Rustup reads [rust-toolchain.toml](../../rust-toolchain.toml) to install Rust 1.101.0, rust-src, rustfmt, Clippy and the bare-metal and UEFI targets.
- Install Clang with C++23 explicit object parameter support, LLD, `llvm-ar`, `llvm-objcopy`, Meson 1.3 or later, Ninja, CMake, GNU Make, GNU m4, patch and Bison.
- Install mtools, e2fsprogs (`mke2fs`, `debugfs` and `e2fsck`) and the time zone compiler `zic`.

Allow network access, time and disk space on the first build. The image includes a [native compiler and SDK](../development/native-toolchain.md) built from pinned sources, including LLVM. For offline use, populate the source cache as described there and cache Cargo dependencies, including `cargo fetch --locked --manifest-path userspace/applications/pdf_viewer/renderer/Cargo.toml`.

## Create the image

**A build initializes fresh volumes.** Shut down any VM using the destination and save its disk elsewhere first. For an existing installation, see [offline replacement](installing.md#update-an-offline-build-image).

```sh
just build-system
```

If memory is tight, use `GULTALL_BUILD_JOBS=1 just build-system`. Leave `build/` in place to reuse intermediate files.

`build/gultall-system.img` is a raw GPT disk. It contains an EFI System Partition, an ext4 root mounted read-only and a writable ext4 data partition. Attach it as a disk. An optical drive cannot boot it.

## Select a build profile

Use `just build --profile NAME` and `python3 tools/gultall.py run --profile NAME`. Each profile has its own default destination. Rebuilding replaces that profile’s disk.

| Profile | Default file under `build/` | Contents |
| --- | --- | --- |
| `system` (default) | `gultall-system.img` | Live desktop, installer, applications, SDK, compiler and interpreters |
| `test` | `gultall-test.img` | System plus hosted Rust, C, POSIX, copying, TLS, formatting, power request and ACL probes |
| `fixture` | `gultall-fixture.img` | Disposable kernel and driver test disk with a dedicated writable root |

`just build-system` is shorthand for the default build. The test profile includes userspace probes only. Tests needing a particular kernel fault or synthetic hardware specify their own switches. Use a clean environment for a normal build. See [testing](../testing/README.md) for examples.

## Start a session

Choose [QEMU](qemu.md), [VirtualBox](virtualbox.md), [VMware Workstation](vmware.md) or a [tested ThinkPad](thinkpads.md). Use UEFI with Secure Boot off for this unsigned image.

The live image signs in automatically. Open **Menu → Terminal** and run `fetch`, `df /` and `df /data`. Use `cd ~` to work in your persistent home directory. Files in `/tmp` disappear at reboot. Run `shutdown` before closing the VM or removing media.
