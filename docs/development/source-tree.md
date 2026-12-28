# Where to make a change

| Change | Start here | Check alongside it |
| --- | --- | --- |
| UEFI startup | [loader](../../loader/) | [Boot handoff](../architecture/boot.md) |
| Algorithms and shared primitives | [core](../../core/) | Host tests for freestanding Rust code |
| Memory, devices, processes and filesystems | [kernel](../../kernel/src/) | [Architecture](../architecture/README.md) and [syscalls](../architecture/syscalls.md) |
| Services, programs or language bindings | [userspace](../../userspace/README.md) | [Application guides](README.md) |
| Defaults and toolchain pins | [config](../../config/README.md) | Image contents after a fresh build |
| Splash, wallpapers and icons | [assets](../../assets/README.md) | [Launcher registration](launcher.md) |
| Image assembly and tests | [tools](../../tools/) and [justfile](../../justfile) | [Test fixtures](../../tools/fixtures/) |
| Third-party sources | [vendor](../../vendor/) | Upstream notices and local patches |

Start from the outcome in the [roadmap](https://github.com/gultall/gultall/issues?q=is%3Aissue%20label%3Aroadmap) or describe the behavior you propose. Trace it across the layers above. For a syscall change, update both native bindings and the syscall reference together. [Test the result](../testing/README.md) from the user's point of view as well as at the affected interface.

## Follow the build

[The command line](../../tools/gultall.py) selects a [profile](../../tools/build/profiles.py).
[Build coordination](../../tools/build/kernel.py) starts the kernel and
[userspace build](../../tools/build/userspace.py). Add program names and source
locations in the [catalog](../../tools/build/programs.py). Shared compile and link
steps live in [libraries.py](../../tools/build/libraries.py). The
[toolchain](../../tools/toolchain/) supplies the SDK. [Image contents](../../tools/image/contents.py)
selects files and notices, [volumes](../../tools/image/volumes.py) constructs the
disk, and the [QEMU launcher](../../tools/emulator/qemu.py) attaches it.

## Find kernel subsystems

[main.rs](../../kernel/src/main.rs) declares the kernel modules. The source
directories group related work while preserving existing crate paths.

- [Architecture](../../kernel/src/arch/), [boot](../../kernel/src/boot/), [memory](../../kernel/src/memory/), [processes](../../kernel/src/process/) and [IPC](../../kernel/src/ipc/).
- [Drivers](../../kernel/src/drivers/), [firmware](../../kernel/src/firmware/), [power](../../kernel/src/power/) and [time](../../kernel/src/time/).
- [Filesystems](../../kernel/src/filesystem/), [security](../../kernel/src/security/), [console](../../kernel/src/console/) and [graphics](../../kernel/src/graphics/).
- [Diagnostics](../../kernel/src/diagnostics/) and [kernel test code](../../kernel/src/tests/).
