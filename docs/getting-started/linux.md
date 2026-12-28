# From a fresh Linux install to the Gultall desktop

Use this guide on an x86-64 installation of Fedora 45, Ubuntu 26.04 LTS or Ubuntu 26.10. You'll build a bootable disk from source, check it in QEMU and start a desktop. You don't need to flash a drive or install Gultall on your computer.

## 1. Prepare the machine

Use a normal account with sudo, a Bash shell and internet access. Enable AMD-V or Intel VT-x in the firmware. If Linux itself runs in a VM, expose hardware virtualization to that VM. The automated checks work over SSH. For the interactive desktop, use a local graphical Linux session.

The test machines had seven virtual CPUs, 13 GiB RAM and a 110 GiB virtual disk each. Smaller configurations may also work. I recommend at least 25 GiB of free disk space for the packages, build tree, Cargo downloads and disposable copies of the disk.

**Fedora 45**

```bash
sudo dnf install -y git
```

**Ubuntu 26.04 LTS and Ubuntu 26.10**

```bash
sudo apt-get update
sudo apt-get install -y git
```

Ubuntu needs the Universe repository for packages such as `just`. The standard Ubuntu cloud images already enable it.

## 2. Clone and install the host tools

If the repository is private, authenticate with GitHub first using an account with read access. You can also use the SSH clone URL with a configured GitHub key.

```bash
git clone --branch master https://github.com/gultall/gultall.git
cd gultall
cat tools/setup/linux.sh
bash tools/setup/linux.sh
source tools/setup/env.sh
```

The [installer](../../tools/setup/linux.sh) runs DNF or APT with sudo. It installs Rust under your account using [rustup](https://rustup.rs/) if needed. It reads [rust-toolchain.toml](../../rust-toolchain.toml) and checks terminal font generation. The build also downloads Cargo crates and [the SDK sources](../development/native-toolchain.md), including LLVM 22.1.0.

Run `source tools/setup/env.sh` from the checkout in **each new Bash session**. This sets the tool search path, activates the local Python environment when present and selects the installed UEFI firmware. You can set `GULTALL_OVMF` yourself before sourcing the file.

## 3. Check KVM and firmware

```bash
ls -l /dev/kvm
test -r /dev/kvm && test -w /dev/kvm && echo 'KVM access OK'
test -r "$GULTALL_OVMF" && echo "Firmware OK  $GULTALL_OVMF"
```

If `/dev/kvm` exists and belongs to group `kvm` but the access check fails, use the following command. Log out completely, log in again, return to the checkout, source the environment file and repeat the checks.

```bash
sudo usermod -aG kvm "$(id -un)"
```

If the device is absent, check virtualization settings on the physical host and nested virtualization when applicable. You can compile without KVM. The launcher and the tests below use it.

## 4. Build the disk

```bash
export GULTALL_BUILD_JOBS=6
just build
ls -lh build/gultall-system.img
```

The first build compiles the system and its native compiler. Expect the LLVM and Clang steps to take most of the time. If memory is tight, reduce the job count to 2 and rerun `just build`. Keep `build/` and `target/` to reuse completed work.

**Rebuilding replaces the system disk and its writable data.** Always stop the VM before rebuilding. Use a separate [working disk](qemu.md#keep-a-separate-working-disk) for anything you want to keep.

## 5. Test a real boot without a display

```bash
just test
run=$(mktemp -d "$PWD/build/smoke.XXXXXXXX")
just test shutdown --image build/gultall-system.img --output "$run/power"
just test symlinks --image build/gultall-system.img --output "$run/links"
```

The first command runs the Rust and Python host tests. The next two start QEMU using disposable disks. Look for the messages reporting desktop boot, reset and S5 power-off, then symlink traversal, persistence and inline/extent storage. The fresh output directory keeps logs from earlier runs separate.

## 6. Start an interactive session

```bash
just run 4 4G gtk
```

In QEMU, switch to the second display. The first shows the firmware console. Wait for the desktop, open **Menu → Terminal** and run the following inside Gultall.

```sh
fetch
df /
df /data
shutdown
```

Use `just run` to start the same disk again. See [QEMU options](qemu.md) and [boot troubleshooting](troubleshooting.md).

## Package reference

The package manager resolves transitive dependencies. Here are the package names to use if you prefer to perform the installation yourself. Use the packages for your release.

**Fedora 45**

```bash
sudo dnf install -y git just python3 python3-pillow clang llvm lld gcc-c++ \
    meson ninja-build cmake make m4 patch bison mtools e2fsprogs binutils \
    gzip tar unzip xz ca-certificates perl tzdata qemu-system-x86 edk2-ovmf
```

The Fedora Cloud image includes `curl-minimal`. If `curl --version` fails, install it with `sudo dnf install curl-minimal`.

**Ubuntu 26.04 LTS and 26.10**

```bash
sudo apt-get update
sudo apt-get install -y --no-install-recommends git just python3 python3-pil \
    python3-venv clang llvm lld libclang-rt-dev build-essential meson ninja-build cmake make \
    m4 patch bison mtools e2fsprogs binutils gzip tar unzip xz-utils curl \
    ca-certificates perl tzdata qemu-system-x86 qemu-system-gui ovmf
```

**Ubuntu 26.04 LTS only** needs the following extra commands from the checkout. Its system packages provide Pillow 12.1.1 with FreeType 2.14.2. The terminal generator requires Pillow 12.3.0 with FreeType 2.14.3. The binary wheel supplies both. Recreate this environment if you remove `build/`.

```bash
python3 -m venv build/venv
source build/venv/bin/activate
python3 -m pip install --only-binary=:all: Pillow==12.3.0
```

**All three releases** need rustup. For a manual install, run these commands from the repository root as your regular user. Review the downloaded installer before running it. Skip the download and installer if you already have rustup.

```bash
mkdir -p build
curl --proto '=https' --tlsv1.2 -fsSL https://sh.rustup.rs -o build/rustup-init.sh
cat build/rustup-init.sh
sh build/rustup-init.sh -y --profile minimal --default-toolchain none
source tools/setup/env.sh
rustup toolchain install --profile minimal --no-self-update
rustc --version
python3 tools/generate_terminal_font.py build
```

The repository pins Rust 1.101.0 (commit `4fe83d837`) with `rust-src`, Clippy, rustfmt and the `x86_64-unknown-none` and `x86_64-unknown-uefi` targets. The hosted standard library patch depends on that compiler revision. Run the checks in step 3 next.

## If a step fails

| Symptom | What to do |
|---|---|
| APT reports a lock on first boot | Wait for cloud-init or automatic updates to finish, then rerun the installer. |
| Terminal font generation reports a version mismatch | On LTS, source the environment in the current shell. Check with `python3 -c 'import PIL; from PIL import features; print(PIL.__version__, features.version("freetype2"))'`. Expect `12.3.0 2.14.3`. |
| The linker cannot find `libclang_rt.asan` or `libclang_rt.ubsan_standalone` | On Ubuntu install `libclang-rt-dev` alongside the distro Clang. These libraries are used by the native host tests. |
| QEMU reports a missing firmware file | Run `source tools/setup/env.sh` and check `echo "$GULTALL_OVMF"`. Fedora uses `/usr/share/edk2/ovmf/OVMF_CODE.fd`. Ubuntu uses `/usr/share/OVMF/OVMF_CODE_4M.fd`. |
| A download fails | Restore network access and rerun the same command. For the SDK archives see [offline preparation](../development/native-toolchain.md). Keep the build's checksum checks enabled. |

## Tested versions

These are the versions observed on the fresh x86-64 guests. Package updates can change them. The exact Rust and font requirements above apply to all three.

| Tool | Fedora 45 Cloud | Ubuntu 26.04.1 LTS | Ubuntu 26.10 |
|---|---|---|---|
| Git | 2.98.0 | 2.53.0 | 2.55.0 |
| just | 1.59.0 | 1.45.0 | 1.57.0 |
| Python | 3.15.0 | 3.14.4 | 3.14.8 |
| rustup | 1.29.4 | 1.29.4 | 1.29.4 |
| Rust and Cargo | 1.101.0 | 1.101.0 | 1.101.0 |
| Host Clang, LLVM and LLD | 23.1.8 | 21.1.8 | 22.1.8 |
| Meson | 1.12.1 | 1.10.1 | 1.10.1 |
| CMake | 4.3.0 | 4.2.3 | 4.3.4 |
| Ninja | 1.13.2 | 1.13.2 | 1.13.2 |
| GNU Make | 4.4.1 | 4.4.1 | 4.4.1 |
| GNU m4 | 1.4.21 | 1.4.21 | 1.4.21 |
| Bison | 3.8.2 | 3.8.2 | 3.8.2 |
| GNU patch | 2.8.1 | 2.8 | 2.8 |
| Binutils | 2.47 | 2.46 | 2.47 |
| mtools | 4.0.49 | 4.0.49 | 4.0.49 |
| e2fsprogs | 1.47.4 | 1.47.2 | 1.47.4 |
| zic (glibc) | 2.44 | 2.43 | 2.44 |
| QEMU | 11.1.4 | 10.2.1 | 11.0.3 |
| OVMF package | 20261117-3.fc45 | 2025.11-3ubuntu7.4 | 2026.05-2ubuntu3 |

## Clean build results

Each VM received a separate checkout of the same Milestone 48a development baseline via a Git bundle from the GitHub clone. Each downloaded its own dependencies with no shared build cache. The three builds ran concurrently with six build jobs per VM. Times cover `just build` only.

| Host image | First build | System disk | Host tests | QEMU boot, reset and shutdown | Symlinks and persistence |
|---|---:|---:|---|---|---|
| [Fedora 45 Cloud](https://fedoraproject.org/cloud/download/) | 47m 37s | 850 MiB | Pass | Pass | Pass |
| [Ubuntu 26.04.1 LTS](https://cloud-images.ubuntu.com/releases/26.04/release/) | 59m 19s | 866 MiB | Pass | Pass | Pass |
| [Ubuntu 26.10](https://cloud-images.ubuntu.com/releases/stonking/release/) | 58m 33s | 866 MiB | Pass | Pass | Pass |

The final host tests include a correction that copies the Rust toolchain pin into a temporary test project. The OS sources were unchanged. The optional trackpad replay needs a separate hardware capture and was skipped. The nested QEMU runs used KVM and verified desktop boot headlessly. The GTK frontend was available on each host. The interactive steps in section 6 were not exercised.
