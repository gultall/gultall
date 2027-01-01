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

## Attach a network

To attach a modern [virtio-net device](../architecture/virtio-net.md) with QEMU user networking, run the following command.

```sh
python3 tools/gultall.py run --network user
```

In Terminal, inspect `cat /sys/network`. Once IPv4 is bound, try `ping -4 -c 3 10.0.2.2` for QEMU's default gateway. User networking filters unsolicited inbound traffic. A lease alone does not establish Internet reachability.

Use `--network none` to disable the emulated NIC explicitly. Omitting both options preserves QEMU's existing defaults.

For two-way Ethernet tests, a host peer can bind a Unix datagram socket at `H` and send frames to `G`. Use distinct short paths in a private temporary directory. Start the peer first and pass `--network-dgram G H` to the launcher with the actual paths. QEMU binds the unused guest path. Each datagram carries one Ethernet frame without an FCS. The Python launcher accepts `network=(guest_path, peer_path)`. Both system and fixture boots expose RDRAND with these profiles.
