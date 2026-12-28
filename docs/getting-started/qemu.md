# Run in QEMU

Install `qemu-system-x86_64` with a GTK or SDL display backend and OVMF. The interactive launcher requires Linux KVM and read/write access to `/dev/kvm`. If your distribution installs the firmware elsewhere, set `GULTALL_OVMF` to the path of its non-Secure-Boot OVMF code file. The default is `/usr/share/edk2/ovmf/OVMF_CODE.fd`.

On Ubuntu 26.04 and 26.10, run `source tools/setup/env.sh` in Bash from the checkout to select `/usr/share/OVMF/OVMF_CODE_4M.fd`. See [Linux setup](linux.md) for KVM access.

After [building the disk](building.md), run from the repository root.

```sh
just run-system
```

The launcher uses Q35, four virtual CPUs, 4 GiB of RAM and a virtio block disk. The host terminal receives serial diagnostics. Select the **second display** for the desktop and pointer. The first shows firmware VGA. To choose the GTK tabs explicitly and use more memory, run `just run-system 4 8G gtk`.

Open **Menu → Terminal**, run `fetch` and try `reboot`. End the session with `shutdown`. [Troubleshoot boot](troubleshooting.md) or [share a host folder](host-sharing.md).

## Keep a separate working disk

With the VM off, copy the image once to an unused name. Repeat only the second command for later sessions.

```sh
cp --reflink=auto build/gultall-system.img build/work.img
python3 tools/gultall.py run --system --system-image build/work.img --cpus 4 --ram 4G
```

For a separate data volume, use a fresh pair of paths and keep both attached on every boot.

```sh
python3 tools/gultall.py build --system --system-image build/split-system.img --split-data build/split-data.img
python3 tools/gultall.py run --system --system-image build/split-system.img --split-data build/split-data.img
```

For a headless check without KVM, see [testing](../testing/README.md).
