#!/usr/bin/env python3
"""Exercise installed ping and automatic networking with an independent L2 peer."""
import argparse
from ipaddress import ip_address
import json
import re
from pathlib import Path
import shutil
import tempfile
import time

from gultall import BUILD, SYSTEM_IMAGE
from tests.accounts.check_runas_administrator import command, wait_file
from tests.accounts.check_session_accounts import read
from tests.desktop.check_file_dialogs import active_application
from tests.desktop.check_terminal import type_text
from tests.desktop.check_desktop_shell import close_welcome
from tests.desktop.check_launcher_helper import launcher
from tests.kernel.check_keyboard_line import Guest
from tests.kernel.network_peer import (
    HOST4, HOST6, LEASE4, LEASE6, LOCAL, OFF4, OFF6, PREFIX, Peer, ip,
)

MODES = ("dual", "v4", "slaac", "managed", "local", "none", "access", "unknown",
         "late-servers", "late-other")


def terminal(guest):
    guest.wait("init: automatic login admitted account=1000", timeout=120)
    screen = launcher(guest)
    close_welcome(guest, screen, "welcome")
    screen.menu()
    type_text(guest, "terminal")
    time.sleep(.4)
    screen.key("ret")
    active_application(screen, (512, 312), "terminal")
    time.sleep(.5)

    return screen


def verify(guest, disk, out, peer):
    screen = terminal(guest)

    def execute(line, name, status=0, *, wait_probes=0):
        observed = len(peer.requests)
        redirection = "2>" if status == 2 else ">"
        branch = "|| echo $?" if status else "&& echo 0"
        command(guest, f"{line} {redirection}~/{name} {branch} >~/{name}-status")
        # Snapshotting pauses QEMU. Keep the guest clock running throughout
        # the delayed response and both subsequent probes.
        if wait_probes:
            peer.wait(lambda: len(peer.requests) >= observed + wait_probes, timeout=10)
        vol = wait_file(guest, disk, out, f"/home/user/{name}-status", str(status).encode(), timeout=30)
        data = read(vol, f"/home/user/{name}")
        (out / name).write_bytes(data)
        return data

    mode = peer.mode
    has_v4 = mode in ("dual", "v4", "late-servers")
    managed = mode in ("managed", "late-servers")
    has_router = managed or mode in ("dual", "slaac", "late-other")
    if has_v4:
        peer.wait(lambda: peer.events.count("probe") >= 3, 40)
        time.sleep(2.2)
    if has_router:
        peer.wait(lambda: len(peer.dad) >= 2, 25)
        time.sleep(1.2)

    report = json.loads(execute("cat /sys/network", "initial"))
    assert report["version"] == 2
    if mode in ("none", "access"):
        if mode == "access":
            assert "requires VERSION_1 without ACCESS_PLATFORM" in guest.text()
            assert not peer.dad and not peer.requests
        assert report["interfaces"] == []
        assert b"no network interface" in execute("ping -c 1 192.0.2.42", "absent", 2)
        return
    nic, = report["interfaces"]
    assert nic["driver"] == "virtio-net" and bytes.fromhex(nic["mac"].replace(":", "")) == peer.mac
    assert nic["carrier"] is (None if mode == "unknown" else True)
    assert nic["last_error"] is None
    v4, v6 = nic["ipv4"], nic["ipv6"]
    assigned = {a["origin"]: ip(a["address"]) for a in v6["addresses"]}
    assert assigned["link-local"] in peer.dad
    targets = []
    if has_v4:
        assert {"OFFER", "ACK"} <= set(peer.events)
        assert v4["state"] == "bound" and ip(v4["address"]) == LEASE4
        assert v4["gateway"] == v4["server"] == "192.0.2.1" and v4["prefix"] == 24
        targets.append((LEASE4, HOST4))
    else:
        assert v4.get("address") is None
    if has_router:
        assert v6["routers"][0]["address"] == "fe80::1"
        assert ip(v6["prefixes"][0]["address"]) == PREFIX
        if mode == "late-other":
            assert peer.solicits and "Information-request" in peer.events
            assert v6["dhcp"] == "configured" and v6["dns"] == ["2001:db8:1::42"]
        if managed:
            assert {"Advertise", "Reply"} <= set(peer.events)
            assert assigned["dhcpv6"] == LEASE6 and "slaac" not in assigned
            source = LEASE6
        else:
            source = assigned["slaac"]
            assert source[:8] == PREFIX[:8]
        assert source in peer.dad
        targets.append((source, HOST6))
    else:
        assert not v6["routers"] and len(assigned) == 1
    if mode in ("local", "unknown"):
        targets.append((assigned["link-local"], LOCAL))
        assert b"Usage:" in execute("ping -c 1 fe80::42", "ambiguous", 2)
        assert b"no route" in execute("ping -c 1 2001:db8:2::42", "unreachable", 2)

    for source, host in targets:
        family = ip_address(host).version
        scope = "%1" if host == LOCAL else ""
        line = f"ping -{family} -c 2 {ip_address(host)}{scope}"
        result = execute(line, f"ping{family}")
        assert b"2 sent, 2 received, 0% loss" in result, result
        assert [data[2:4] for src, dst, data in peer.requests if (src, dst) == (source, host)] == [
            b"\0\1", b"\0\2"]
        peer.challenge(source, host)
        if host != LOCAL:
            off = OFF4 if family == 4 else OFF6
            assert b"1 received" in execute(f"ping -c 1 {ip_address(off)}", f"routed{family}")
            assert any((src, dst) == (source, off) for src, dst, _ in peer.requests)

    if mode == "v4":
        peer.delay_next = True
        output = execute("ping -c 3 192.0.2.42", "delayed", wait_probes=3)
        assert b"3 received" in output
        assert float(re.search(rb"time=([0-9.]+) ms", output)[1]) > 1000, output
        first, second, third = peer.sent_times[-3:]
        # Allow for scheduling latency between QEMU and the datagram peer.
        assert second - first >= 1.25 and third - second >= .9, peer.sent_times

    if mode == "dual":
        parallel = len(peer.requests)
        command(guest, "ping -4 -c 9 192.0.2.42 >~/parallel4 &")
        execute("ping -6 -c 2 2001:db8:1::42", "parallel6")
        command(guest, "wait && echo 0 >~/joined-status")
        vol = wait_file(guest, disk, out, "/home/user/joined-status", b"0")
        assert b"9 sent, 9 received" in read(vol, "/home/user/parallel4")
        assert HOST6 in [dst for _, dst, _ in peer.requests[parallel+1:-1]]
        count = len(peer.requests)
        peer.drop = True
        assert b"3 sent, 0 received, 100% loss" in execute("ping -c 3 192.0.2.42", "loss", 1)
        assert len(peer.requests) == count + 3
        command(guest, "ping 192.0.2.99")
        peer.wait(lambda: "unresolved" in peer.events)
        screen.chord("ctrl", "c")
        time.sleep(.3)
        command(guest, "echo $? >~/interrupted")
        wait_file(guest, disk, out, "/home/user/interrupted", b"130")
        peer.drop = False
        peer.advertise(lifetime=0)
        assert b"no route" in execute("ping -c 1 2001:db8:2::42", "withdraw6", 2)
        assert b"1 received" in execute("ping -c 1 192.0.2.42", "stable4")
        assert peer.events.count("unresolved") == 1
        peer.advertise()
        peer.withdraw_v4()
        assert b"no route" in execute("ping -c 1 192.0.2.42", "withdraw4", 2)
        assert b"1 received" in execute("ping -c 1 2001:db8:2::42", "stable6")
    final, = json.loads(execute("cat /sys/network", "final"))["interfaces"]
    for key in ("tx_packets", "rx_packets", "tx_bytes", "rx_bytes"):
        assert final[key] > nic[key]


def run(image, out, mode, accel):
    out.mkdir(parents=True)
    disk = out / "live.img"
    shutil.copyfile(image, disk)
    with tempfile.TemporaryDirectory(dir=BUILD) as directory, Peer(Path(directory), mode) as peer:
        network = "none" if mode == "none" else (peer.guest, peer.address)
        def configure(args):
            option = {"access": "iommu_platform=on", "unknown": "status=off"}.get(mode)
            if option:
                index = next(i for i, a in enumerate(args) if a.startswith("virtio-net-pci,"))
                args[index] += "," + option

        with Guest(4, "desktop", root=out, system_image=disk, network=network, graphics=True,
                   command_transform=configure,
                   ram=2048, accel=accel, graphics_size=(800, 600), debug_exit=False) as guest:
            try:
                verify(guest, disk, out, peer)
            finally:
                (out / "events").write_text(repr((peer.events, peer.requests, peer.responses)))
                guest.capture("terminal-result", display=1)
    print(f"{mode} networking passed ({accel})", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", type=Path, default=SYSTEM_IMAGE)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--accel", choices=("kvm", "tcg"), default="tcg")
    parser.add_argument("--mode", action="append", choices=MODES)
    args = parser.parse_args()
    for mode in args.mode or MODES:
        run(args.image.resolve(), args.output.resolve()/mode, mode, args.accel)
