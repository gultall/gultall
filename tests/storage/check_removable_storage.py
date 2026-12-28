#!/usr/bin/env python3
"""Qualify M45a's RAM filesystems and cross-type ext4 formatting."""

import argparse
from pathlib import Path
import shutil
import subprocess

import expected_version
import gultall
from tests.desktop.check_launcher_helper import launcher
from tests.boot.check_startup import label_pixels
from tests.hardware.check_usb_boot_usb_root import PROMPT
from tests.storage.check_nvme import boot, dialog, digest
from tests.storage.check_gpt import expect
from tests.desktop.check_locking import boot as boot_desktop
from tests.desktop.check_desktop_shell import close_welcome
from tests.accounts.check_runas_administrator import command
from tests.applications.check_file_manager import read_file, wait_file
from tests.desktop.check_control_panel import terminal_ready


def ramfs(check):
    first, second = "/tmp/ram-a", "/tmp/ram-b"
    for path in (first, second):
        check(f"mkdir {path}")
        check(f"disk mount-ramfs {path}", f"Mounted ramfs at {path}")
    check(f"write {first}/saved ram-first")
    check(f"cat {second}/saved", "error -2")
    check(f"write {second}/saved ram-second")
    check(f"cat {first}/saved", "ram-first")
    check(f"cat {second}/saved", "ram-second")
    check("write /tmp/m45a-saved tmp-works")

    full = "/tmp/ram-full"
    check(f"mkdir {full}")
    check(f"write {full}/saved preserved")
    check(f"disk mount-ramfs {full}", "error -39")
    check(f"cat {full}/saved", "preserved")
    check(f"disk mount-ramfs {first}", "error -16")

    inner = f"{first}/child"
    check(f"mkdir {inner}")
    check(f"disk mount-ramfs {inner}", "Mounted ramfs")
    check(f"disk unmount-ramfs {first}", "error -16")
    for path in (inner, first, second):
        check(f"disk unmount-ramfs {path}", f"Unmounted ramfs at {path}")
    check(f"cat {first}/saved", "error -2")
    check(f"disk mount-ramfs {first}", f"Mounted ramfs at {first}")
    check(f"cat {first}/saved", "error -2")
    check(f"disk unmount-ramfs {first}", f"Unmounted ramfs at {first}")
    check("cat /tmp/m45a-saved", "tmp-works")
    check("cat /etc/version.jsonc", expected_version.LABEL)


def desktop_ramfs(image, output, accel):
    output.mkdir(parents=True)
    disk = output / "boot.img"
    shutil.copyfile(image, disk)
    with boot_desktop(disk, output, "ramfs", accel) as guest:
        guest.wait("init: automatic login admitted account=1000")
        screen = launcher(guest)
        close_welcome(guest, screen, "owner-welcome")
        screen.menu()
        command(guest, "terminal")
        terminal_ready(screen, "ramfs-terminal")
        expected = []

        def check(line, token=None):
            index = len(expected)
            expected.append(token)
            command(guest, f"{line} > ~/ramfs-{index} 2> ~/ramfs-error-{index}")

        ramfs(check)
        command(guest, "write ~/ramfs-done complete")
        home = "/home/user"
        data = wait_file(guest, disk, output, home + "/ramfs-done", b"complete")
        for index, token in enumerate(expected):
            result = read_file(data, f"{home}/ramfs-{index}") + read_file(
                data, f"{home}/ramfs-error-{index}"
            )
            if token is not None:
                assert token.encode() in result, (index, token, result)
            else:
                assert b"error " not in result, (index, result)
    print("M45a independent RAM filesystems and mount/detach rejection paths passed")


def format_partitions(image, output, accel):
    output.mkdir(parents=True)
    system = output / "boot.img"
    shutil.copyfile(image, system)
    disk = output / "format.img"
    with disk.open("xb") as stream:
        stream.truncate(256 << 20)
    subprocess.run(
        [
            "sgdisk",
            "--new=1:2048:133119", "--typecode=1:ef00",
            "--new=2:133120:264191", "--typecode=2:8300",
            "--new=3:264192:395263", "--typecode=3:ef00",
            disk,
        ],
        check=True,
    )
    filesystems = ("ext4", "fat32", "exfat")
    with boot(output, "format", system, (disk,), accel) as guest:
        guest.wait(f"SPLASH ready: {expected_version.LABEL}")
        label_pixels(guest.capture("splash-version"), expected_version.LABEL, 181)
        guest.wait(PROMPT)
        expect(guest, "cat /sys/summary", expected_version.RELEASE)
        expect(guest, "fetch", expected_version.RELEASE)
        expect(guest, "mkdir /tmp/ram-unauthenticated")
        expect(guest, "disk mount-ramfs /tmp/ram-unauthenticated", "error -13")
        for index, filesystem in enumerate(filesystems, 1):
            line = f"format -T {filesystem} /dev/nvme0p{index}"
            before = digest(disk)
            declined = dialog(guest, line, False)
            assert "No changes written." in declined, declined
            assert before == digest(disk)
            result = dialog(guest, line, True)
            assert f"{filesystem} created and flushed." in result, result
        protected = dialog(guest, "format -T ext4 /dev/usb0p1", True)
        assert "error -16" in protected, protected

    tools = (("e2fsck", "-fn"), ("fsck.fat", "-n"), ("fsck.exfat", "-n"))
    for index, (filesystem, check) in enumerate(zip(filesystems, tools, strict=True)):
        volume = output / f"format.{filesystem}"
        subprocess.run(
            ["dd", f"if={disk}", f"of={volume}", "bs=1M",
             f"skip={1 + 64 * index}", "count=64", "status=none"],
            check=True,
        )
        subprocess.run([*check, volume], check=True)
    print("M45a version, unauthenticated mount rejection and cross-type formatting passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", type=Path, default=gultall.BUILD / "gultall-system.img")
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--accel", choices=("kvm", "tcg"), default="tcg")
    args = parser.parse_args()
    output = args.output.resolve()
    format_partitions(args.image, output / "format", args.accel)
    desktop_ramfs(args.image, output / "desktop", args.accel)


if __name__ == "__main__":
    main()
