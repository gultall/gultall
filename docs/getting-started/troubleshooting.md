# Troubleshoot startup

| Symptom | What to check |
| --- | --- |
| No bootable device | Use x86-64 EFI, Secure Boot off and a whole GPT disk. In VirtualBox and Workstation check the NVMe controller and attach the converted disk as a hard drive. |
| QEMU cannot start | Check `/dev/kvm` permissions, the selected display backend and `GULTALL_OVMF`. The launcher needs a readable OVMF code file. |
| QEMU shows a stationary firmware screen | Switch from VGA to the second, virtio GPU display and click inside it for input. |
| Splash stops progressing | Press **Esc** for the boot log. Record the last phase and capture serial output. The VM guides describe where to find it. |
| Data mount fails | Press **Esc** to see the expected partition UUID. **R** opens a recovery shell at `/`. **X** restarts. Shut down before reattaching the matching data disk of a split image. |
| Desktop shell stops responding | Try **Ctrl+Alt+Shift+Esc** to restart the shell while keeping the compositor and applications running. |

Without a keyboard a startup failure goes directly to text diagnostics. For a kernel panic, preserve the full serial report before restarting. Include the build label, machine or VM settings, disk layout and steps to reproduce when [reporting an issue](https://github.com/gultall/gultall/issues).

## Storage diagnostics

If applications stop launching, press **Ctrl+Alt+F11** on a physical keyboard.
The kernel opens the same screen automatically when it permanently loses
the mounted system disk. No special boot entry or running Terminal is needed.

Photograph **F1** (overview) before restarting. Use **F2** for the kernel log,
**F3** for all recorder events, **F4** for storage and **F5** for process faults.
Times are milliseconds since boot, newest first. Compare the earliest storage
failure with the time of the application fault. A separate data disk failure
is shown when you open the screen manually.

Use **Up/Down** or **Page Up/Page Down** to scroll and **Left/Right** for
long lines. **End** refreshes the snapshot. **Esc** returns to the previous
display. Closing diagnostics cannot restore a lost disk. Records disappear
on reboot. See [flight recorder details](../architecture/flight-recorder.md)
for optional verbose logging.

[Platform guides](../README.md) · [Boot sequence](../architecture/boot.md)
