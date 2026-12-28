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

[Platform guides](../README.md) · [Boot sequence](../architecture/boot.md)
