# Share a host folder with QEMU

On Linux, choose one directory writable by your host account. Start
virtiofsd in a terminal with an owner-only socket directory. Use the
installed executable path if `virtiofsd` is outside PATH.

```sh
share_dir=/absolute/path/to/the/export
socket_dir=$(mktemp -d)
printf '%s\n' "$socket_dir/host.sock"
virtiofsd --shared-dir "$share_dir" --socket-path "$socket_dir/host.sock" \
  --sandbox namespace --cache never --no-announce-submounts \
  --inode-file-handles=never --modcaps=-dac_override:-dac_read_search:-fowner \
  --uid-map ":0:$(id -u):1:" --gid-map ":0:$(id -g):1:"
```

In another terminal, run the system image with the printed socket path.

```sh
python3 tools/gultall.py run --system --host-share-socket /path/printed/above/host.sock
```

Open Terminal and run `ls /mnt/host`, or open a shared text file in
Editor. The default mount tag is `gultall-host`. Set
`GULTALL_HOST_SHARE_TAG` to the same value at build and run time to select a
different tag. Omit the socket option for an ordinary disk boot.
Host changes are visible on a fresh lookup, and guest writes that the
daemon acknowledged survive a QEMU restart. If virtiofsd disconnects,
share I/O returns EIO and the native system volume remains available.
Reboot with a live daemon to resume sharing.
[Permission mapping, visibility, and flush contract](../architecture/host-sharing.md)
