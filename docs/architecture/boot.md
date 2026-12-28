# From UEFI to the desktop

1. Firmware starts the [UEFI loader](../../loader/). The loader selects the system, loads the kernel and passes the memory map, framebuffer and boot information across the firmware boundary.
2. The [kernel](../../kernel/src/boot/mod.rs) establishes memory ownership, starts processors and initializes devices. The splash reports processor count, usable memory, build and startup phase. Press **Esc** to inspect the log.
3. The kernel mounts the system volume and starts `/bin/init`. The [filesystem layout](filesystem-layout.md#volumes-and-boot) describes how root and data partitions are selected. A missing data volume leads to [recovery](../getting-started/troubleshooting.md).
4. [Init](../../userspace/services/init/init.rs) starts services from the system and machine [configuration](../../config/README.md). The authenticated session gives the compositor and [desktop shell](desktop-shell.md) their environment and permissions. The live image uses automatic sign-in.

## Identify a build

The image builder snapshots [config/version.jsonc](../../config/version.jsonc) into `build/version.jsonc` and packages it as `/etc/version.jsonc`. Set `GULTALL_VERSION_CONFIG` to use another file for a build and its tests. A missing or invalid label displays `Version unknown`.

[tools/gultall.py](../../tools/gultall.py) generates `build/version.rs` with the label, UTC date and kernel release. Set `SOURCE_DATE_EPOCH` in Unix seconds to select the date. `kernel_release` converts `Milestone 48a` to `0.48.1`. An unsuffixed milestone uses patch zero and an unrecognized label yields JSON null. This identifier describes the running kernel independently of any published release. Use `fetch` in Terminal to check the image you booted.
