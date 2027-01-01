"""Exercise call 77 and restricted descendants in the ordinary graphical login."""
import argparse
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

import disk_layout
from gultall import BUILD, SYSTEM_IMAGE
from build.libraries import c_payload
from image.volumes import acl_value
from tests.boot.check_installer import layout
from tests.accounts.check_runas_administrator import command, wait_file
from tests.kernel.check_network import terminal
from tests.kernel.check_graphics import pixel
from tests.kernel.check_keyboard_line import Guest
from tests.kernel.network_peer import Peer, HOST4, HOST6


def run(image, output, accel, outside):
    output.mkdir(parents=True)
    disk = output / "live.img"
    shutil.copyfile(image, disk)
    # Only the disposable root partition gains a test executable.
    c_payload("network_authority", "tests/probes/network_authority",
              defines=("NETWORK_OUTSIDE_LOGIN",) if outside else ())
    root = layout(disk).parts[1]
    volume = disk_layout.extract_partition(disk, root, output / "root.img")
    acl = output / "program.acl"
    acl.write_bytes(acl_value(False, 0o755))

    def edit(operation):
        result = subprocess.run(['debugfs', '-w', '-R', operation, volume],
                                check=True, capture_output=True)
        assert len(result.stderr.splitlines()) == 1, result.stderr

    if outside:
        edit('rm /gultall.install')
    paths = ('/bin/greeter', '/usr/libexec/crashd') if outside else ('/bin/network-authority',)
    for path in paths:
        if outside:
            edit(f'rm {path}')
        edit(f'write {BUILD}/network_authority.elf {path}')
        edit(f'ea_set -f {acl} {path} trusted.gultall.acl')
        edit(f'set_inode_field {path} mode 0100755')
    with disk.open("r+b") as target, volume.open("rb") as source:
        target.seek(root.first * disk_layout.SECTOR)
        shutil.copyfileobj(source, target)
    with tempfile.TemporaryDirectory(dir=BUILD) as folder, Peer(Path(folder), "dual") as peer:
        with Guest(4, "desktop", root=output, system_image=disk,
                   network=(peer.guest, peer.address), graphics=True, ram=2048,
                   accel=accel, graphics_size=(800, 600), debug_exit=False) as guest:
            if outside:
                guest.wait("init: greeter exited kind=1 status=42", timeout=90)
                guest.wait("crashd.jsonc: exited kind=1 status=42", timeout=45)
                assert not peer.requests and not {"ARP", "NS"}.intersection(peer.events)
                print("Greeter and unsigned service rejected for both families", flush=True)
                return
            screen = terminal(guest)
            peer.wait(lambda: peer.events.count("probe") >= 3 and len(peer.dad) >= 2, 25)
            time.sleep(2.5)
            peer.drop_sequence = b"\xfa\xce"
            command(guest, "/bin/network-authority && echo 0 >~/authority-status || echo $? >~/authority-status")
            wait_file(guest, disk, output, "/home/user/authority-status", b"0", timeout=35)
            # Direct parent and child probes and one child-launched ping per family.
            assert [dst for _, dst, _ in peer.requests[:6]] == [HOST4, HOST6] * 3
            assert len(peer.requests) == 20, peer.requests
            assert all(data[2:4] == peer.drop_sequence for _, _, data in peer.requests[6:18])
            assert [dst for _, dst, _ in peer.requests[18:]] == [HOST4, HOST6]
            command(guest, "runas Administrator /bin/network-authority recovered && echo ok >~/granted")
            guest.wait("init: trusted runas prompt ready")
            command(guest, "password")
            wait_file(guest, disk, output, "/home/user/granted", b"ok", timeout=45)
            command(guest, "/bin/network-authority broker || echo $? >~/restricted")
            wait_file(guest, disk, output, "/home/user/restricted", b"42", timeout=30)
            assert [dst for _, dst, _ in peer.requests[20:]] == [HOST4, HOST6]
            command(guest, "ping 192.0.2.99")
            peer.wait(lambda: "unresolved" in peer.events)
            screen.menu()
            screen.click(70, 532)
            screen.see("logout-dialog", lambda im: pixel(im, 236, 164) == bytes.fromhex("1e4d99"))
            screen.key("down")
            screen.key("down")
            screen.key("ret")
            guest.wait("init: graphical sign-in ready", timeout=45)
            count = len(peer.events)
            time.sleep(3)
            assert "unresolved" not in peer.events[count:]
    print("Echo inheritance, budgets, delegation and logout passed", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", type=Path, default=SYSTEM_IMAGE)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--accel", choices=("kvm", "tcg"), default="tcg")
    parser.add_argument("--outside", action="store_true", help="test the greeter and unsigned service")
    args = parser.parse_args()
    run(args.image.resolve(), args.output.resolve(), args.accel, args.outside)
