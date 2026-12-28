# Install Gultall on another disk

You can use the live desktop indefinitely. Installation gives you an independent boot disk. **Installation can erase all partitions and files on the selected disks.** Back up first and disconnect unrelated drives.

1. With the machine off, prepare a separate disposable target. On a [ThinkPad](thinkpads.md) boot from USB with an internal NVMe target. For [VirtualBox](virtualbox.md) or [Workstation](vmware.md), add a blank disk on a second NVMe controller. In QEMU use two separate virtio block devices.
2. Boot the live image. Check disk identities and capacities with `disk list`. Open **Menu → Programs → Installer** (Bitblast) and choose **Continue**. Only the live image includes the installer.
3. Choose the system disk and the disk for `/data`. These can be the same target. Set sizes in MB, GB, MiB or GiB. **Custom partitioning** lets you edit the table and assign roles. For an existing installation, **Find existing Gultall** can identify a data partition to preserve.
4. Select **Review layout**. Review every deletion and format operation, including the data partition. If the layout matches your intent, check the acknowledgement and choose **Install Gultall**. **Stop at safe point** stops after the active stage and cannot undo writes.
5. When installation finishes, shut down. Detach the live media and boot the target using UEFI. Sign in, check `df /` and `df /data` and verify a file saved in your home survives reboot.

See [filesystem layout](../architecture/filesystem-layout.md) for volumes and boot selectors.

## Update an offline build image

A fresh build initializes a new installation. To update an existing QEMU
installation, shut it down and build the replacement at a different path.

```sh
python3 tools/gultall.py build --system --system-image build/replacement.img
python3 tools/gultall.py replace-system --system-image build/gultall-system.img --replacement build/replacement.img
```

Replacement updates the EFI and system partitions of the offline image while
preserving partition identities, boot selectors, and data. It requires matching
EFI and system partition capacities. The same command updates the system image
of a split installation.
