# From UEFI to the desktop

1. Firmware starts the [UEFI loader](../../loader/). The loader selects the system, loads the kernel and passes the memory map, framebuffer and boot information across the firmware boundary.
2. The [kernel](../../kernel/src/boot/mod.rs) establishes memory ownership, starts processors and initializes devices. The splash reports processor count, usable memory, build and startup phase. Press **Esc** to inspect the log.
3. The kernel mounts the system volume and starts `/bin/init`. The [filesystem layout](filesystem-layout.md#volumes-and-boot) describes how root and data partitions are selected. A missing data volume leads to [recovery](../getting-started/troubleshooting.md).
4. [Init](../../userspace/services/init/init.rs) starts services from the system and machine [configuration](../../config/README.md). The authenticated session gives the compositor and [desktop shell](desktop-shell.md) their environment and permissions. The live image uses automatic sign-in.

## Identify a build

Run `fetch` in Terminal or open an application's About dialog to see the build shown during startup. For example, `2026.12.28.1461d2d.dirty` identifies the UTC build date and the first seven hexadecimal digits of the Git commit. Staged changes, unstaged changes and non-ignored untracked files add `.dirty`. Set `SOURCE_DATE_EPOCH` in Unix seconds to select the UTC date.

The [image builder](../../tools/image/boot.py) records the identifier once in `build/version.jsonc` and packages the same bytes at `/etc/version.jsonc`. The kernel reports the full identifier as `kernel_release` in `/sys/summary`. The separate `build_date` field remains available.

For a source archive without Git metadata, set `GULTALL_VERSION_CONFIG` to a saved version file. This override also supports historical milestone labels and their numeric kernel releases. Without Git metadata or a valid override the splash shows `Version unknown`.
