# Running on a ThinkPad

Both configurations were tested on physical hardware during M45e and M45h. Match the machine type, firmware and devices before assuming another ThinkPad will work.

The [M48a screenshots](../screenshots/README.md) show the desktop and applications running on the Intel P16 Gen 2. The detailed device checks below come from the earlier tests. The AMD P16s Gen 4 has not been retested for this guide on M48a.

| Component | ThinkPad P16 Gen 2 | ThinkPad P16s Gen 4 AMD |
| --- | --- | --- |
| Machine type | 21FACTO1WW | 21RX000JUS |
| UEFI | N3TET55W 1.55 | R2XET42W 1.22 |
| Processor | Intel Core i7-13850HX, 20 cores, 28 threads | AMD Ryzen AI 9 HX PRO 370, 24 threads |
| Memory | 32 GiB installed | About 87.6 GiB usable at boot |
| DMA remapping | Intel VT-d | AMD-Vi |
| USB xHCI | `00:14.0` | `c6:00.0` and `c6:00.4` |
| Internal NVMe | SK hynix 1 TB and Samsung 256 GB | Micron 2 TB |
| I²C touchpad | ELAN0685, GSI 53 | ELAN0688, DesignWare, GPIO 8 |
| Panel brightness | DG2 PWM | Firmware framebuffer, [brightness unavailable](https://github.com/gultall/gultall/issues/32) |

Both machines booted the same USB image to a graphical session. Tests covered the built-in keyboard, TrackPoint, touchpad, external USB input, AC and battery changes, power button, restart, shutdown and persistent data.

- **Intel** — The founder also ran an installed system on the smaller NVMe with 16 GB for the root volume and 32 GB for data. These are example sizes. Shutdown stayed off on retest after an unexplained restart. [Thermal and lap detection](https://github.com/gultall/gultall/issues/46) remains unverified.
- **AMD** — Testing covered removable storage, including BOT and UAS eject, reconnect and readback. The internal NVMe was detected. Installation to it has not been verified.

See also [dock detection](https://github.com/gultall/gultall/issues/77) and [power management](https://github.com/gultall/gultall/issues/62).

## Prepare a USB drive on Linux

Back up valuable files first. Disconnect unrelated storage before booting Gultall because the system can mount additional volumes writable. Start with [the live disk](building.md) and a disposable USB drive. Install util-linux and sudo.

1. Run `lsblk -o NAME,TRAN,SIZE,MODEL,SERIAL,MOUNTPOINTS`. Identify the whole USB disk by model, capacity and serial number.
2. Unmount every mounted partition on that drive, for example `udisksctl unmount -b /dev/sdX1`.
3. **The next command erases the entire selected disk.** Replace `/dev/sdX` with the verified whole USB device. Run as your normal user.

```sh
just flash-image /dev/sdX build/gultall-system.img
```

Check the displayed identity and image digest before typing `ERASE` followed by the resolved disk path as prompted. The helper uses sudo for the write. Wait for the readback check to finish before unplugging.

## Boot and verify

Use UEFI boot with Secure Boot off and VT-d or AMD-Vi available. Connect the drive directly. Press **F12** at the Lenovo logo and select the UEFI USB entry. At the Gultall loader, press **Down** during the one-second countdown if you need the menu, then select Gultall and press **Enter**.

Press **Esc** during the splash for diagnostics. At the desktop, open Terminal and run `fetch`, `disk list`, `lsusb` and `df /data`. Check the keyboard and pointing devices. Save a file in your home directory, restart from the same drive and reopen it. Use `shutdown` and wait for power-off before removing the drive.

[Boot troubleshooting](troubleshooting.md) · [Optional installation](installing.md)
