"""Exercise simultaneous xHCI requests on disposable USB disks via QEMU."""
import argparse
import re
from pathlib import Path
import shutil
import time

from tests.accounts.check_runas_administrator import command, wait_file
from tests.boot.check_installer import layout
from tests.desktop.check_shutdown import system_disk_stats
from tests.hardware.check_usb_boot import boot, launch_terminal, terminal
from tests.hardware.check_usb_hid import SEAT, select_mouse
from tests.kernel.check_keyboard_line import Guest
from tests.kernel.check_graphics import mouse, read_ppm, rel
from tests.storage.check_removable_hotplug import media


# 4096 bytes at 133 B/s takes about 30.8 seconds. Keep the simulated
# backend delay finite and near the command deadline because QEMU can
# block the entire VM while draining cancelled storage transfers.
TIMEOUT_RATE = 133


def throttle(guest, rate, *, read=False):
    guest.qmp("block_set_io_throttle", {
        "device": "system", "bps": 0, "bps_rd": rate if read else 0,
        "bps_wr": 0 if read else rate,
        "iops": 0, "iops_rd": 0, "iops_wr": 0,
    })


def stall(guest, path, rate):
    before = system_disk_stats(guest)["wr_operations"]
    throttle(guest, rate)
    command(guest, f"write ~/{path} witness")
    # Wait for the first write to consume the available credit.
    end = time.monotonic() + 10
    while system_disk_stats(guest)["wr_operations"] == before:
        assert time.monotonic() < end, guest.text()[-1000:]
        time.sleep(.05)
    time.sleep(1.2)


def read_reset(guest, disk, output, screen):
    # Fetch an executable that has not been used by the startup sequence.
    # A failed demand read can terminate that one command.
    throttle(guest, TIMEOUT_RATE, read=True)
    command(guest, "lsusb")
    guest.wait("USB BOT recovery", timeout=90, expected_fault=True)
    throttle(guest, 0)
    assert "reset=Ok(())" in guest.text()
    assert "USB boot storage (read) transport failed (Timeout)" in guest.text()
    # The throttled executable page may belong to the terminal itself.
    # Keep a surviving shell. If the failed page took down the window,
    # start a fresh session before checking for a durable write.
    time.sleep(3)
    _, _, pixels = read_ppm(guest.capture("after-recovery", display=1))
    if pixels.count(bytes.fromhex("55ff55")) < 30:
        screen.expected_fault = True
        launch_terminal(guest, screen, "recovered-terminal")
    command(guest, "write ~/read-ok witness")
    wait_file(guest, disk, output, "/home/user/read-ok", b"witness")
    faults = [line for line in guest.text().splitlines() if "USER_FAULT" in line]
    assert len(faults) <= 1 and all("reason=executable-io" in line for line in faults), faults
    assert "FATAL" not in guest.text()
    assert "retired boot slot" not in guest.text()
    print("USB read timeout, BOT reset and subsequent write passed")


def slow_scan(image, output, accel):
    """Check live input between two throttled reads of the partition map."""
    output.mkdir(parents=True)
    disk = output / "system.img"
    shutil.copyfile(image, disk)
    other = media(output, "slow")
    options = ["-no-shutdown", "-vga", "none", "-device", "VGA,id=display1",
               "-drive", f"if=none,id=other,format=raw,file={other},throttling.bps-read=4096"]
    with Guest(4, "guest", root=output, system_image=disk, ram=1024, accel=accel,
               debug_exit=False, text_profile=True, system_usb=True, allow_reboot=True,
               system_usb_port=1, extra_options=options) as guest:
        guest.wait("init: desktop ready", timeout=60)
        guest.qmp("device_add", {"driver": "usb-mouse", "bus": "xhci.0",
                                 "id": "test-mouse", "port": "4"})
        guest.wait(SEAT)
        select_mouse(guest)
        mouse(guest, rel("x", 1))
        guest.wait("USB HID stats:")
        before = guest.text()
        guest.qmp("device_add", {"driver": "usb-storage", "bus": "xhci.0",
                                 "id": "second", "port": "2", "drive": "other"})
        read = "opcode=0x28"
        guest.wait(read, count=before.count(read) + 1, timeout=15)
        for i in range(48):
            mouse(guest, rel("x", 1 if i % 2 else -1))
            time.sleep(.015)
        published = "USB: published removable disk usb2"
        guest.wait(published, timeout=30)
        log = guest.text()[len(before):].split(published)[0]
        batch = re.search(r"USB HID stats:.* n=16 .* loss=0 ", log)
        assert batch and log.index(read) < batch.start() < log.rindex(read), log
    print("USB mouse delivered input during a throttled partition scan")


def cold_boot(guest, disk, output):
    guest.wait("mountd: mounted", timeout=30)
    match = re.search(r"mountd: mounted (/mnt/[^ ]+) read-write", guest.text())
    assert match, guest.text()[-1500:]
    # Fetch from the external disk and force writes to the boot disk.
    command(guest, f"cat {match[1]}/note > ~/external-copy")
    wait_file(guest, disk, output, "/home/user/external-copy", b"second")
    command(guest, "shutdown")
    guest.wait("power: services retired and native storage flushed")
    assert "transport failed" not in guest.text()
    print("Cold boot with USB storage behind a hub and boot-disk write passed")


def qualify(image, output, accel, reset, cold):
    output.mkdir(parents=True)
    disk = output / "system.img"
    shutil.copyfile(image, disk)
    other = None if reset else media(output, "second")
    data = layout(disk).parts[2]
    with boot(output, "guest", disk, accel, direct=True, other=other if cold else None) as guest:
        _, screen = terminal(guest, data.identity, hub=False)
        if cold:
            cold_boot(guest, disk, output)
            return
        if reset:
            read_reset(guest, disk, output, screen)
            return
        # Prepare the backend before throttling. Adding a block graph node
        # can force QEMU to drain pending requests on other disks.
        guest.qmp("blockdev-add", {"node-name": "other", "driver": "raw",
                                 "file": {"driver": "file", "filename": str(other)}})
        guest.qmp("device_add", {"driver": "usb-uas", "bus": "xhci.0", "port": "2",
                                 "id": "second", "attached": False})
        guest.qmp("device_add", {"driver": "scsi-hd", "drive": "other",
                                 "bus": "second.0", "lun": 0, "id": "slow-sibling"})
        stall(guest, "slow", 1)
        guest.qmp("qom-set", {"path": "/machine/peripheral/second",
                              "property": "attached", "value": True})
        guest.wait("USB UAS: completed two overlapping tagged commands", timeout=10)
        guest.wait("mountd: mounted", timeout=10)
        before = guest.text().count("USB HID stats:")
        for _ in range(350):
            mouse(guest, rel("x", 1))
            time.sleep(.01)
        guest.wait("USB HID stats:", count=before + 1, timeout=5)
        assert "transport failed" not in guest.text()
        count = guest.text().count("opcode=0x2a")
        throttle(guest, 0)
        guest.wait("opcode=0x2a", count=count + 1, timeout=10)
        wait_file(guest, disk, output, "/home/user/slow", b"witness")
        stall(guest, "timeout", TIMEOUT_RATE)
        guest.wait("retired boot slot", timeout=60)
        assert "transport failed (Timeout)" in guest.text()
        assert "controller stop:" not in guest.text()
        guest.qmp("device_add", {"driver": "usb-mouse", "id": "survivor",
                                "bus": "xhci.0", "port": "3"})
        guest.wait("USB HID: attached", count=2)
        assert guest.qmp("query-status")["running"]
    print("USB progress during delayed write and boot timeout isolation passed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--accel", choices=("kvm", "tcg"), default="kvm")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--read-reset", action="store_true")
    mode.add_argument("--cold", action="store_true")
    mode.add_argument("--slow-scan", action="store_true")
    args = parser.parse_args()
    if args.slow_scan:
        slow_scan(args.image.resolve(), args.output.resolve(), args.accel)
    else:
        qualify(args.image.resolve(), args.output.resolve(), args.accel, args.read_reset, args.cold)
