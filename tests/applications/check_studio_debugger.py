#!/usr/bin/env python3
"""Debug a console application through the installed Studio keyboard and editor."""

import argparse
from pathlib import Path
import shutil
import time

from tests.accounts.check_runas_administrator import command
from tests.accounts.check_session_accounts import read
from tests.applications.check_file_manager import Manager, dialog_active, launch_terminal
from tests.applications.check_studio_forms import stage
from tests.desktop.check_desktop_shell import close_welcome
from tests.desktop.check_file_dialogs import active_application
from tests.desktop.check_terminal import type_text
from tests.desktop.check_launcher_helper import launcher
from tests.desktop.check_locking import data_snapshot
from tests.kernel.check_graphics import pixel, read_ppm
from tests.kernel.check_keyboard_line import Guest


def verify(guest, disk, out):
    guest.wait("init: automatic login admitted account=1000", timeout=120)
    screen = launcher(guest)
    close_welcome(guest, screen, "welcome")
    launch_terminal(screen)
    active_application(screen, (512, 312), "terminal")
    time.sleep(.5)
    command(guest, "cd ~ && rad new --console Probe && cat debug-run.ts > Probe/main.ts && file-manager Probe")
    manager = Manager(screen, launch=False)
    manager.wait_rows("project-files", 2)
    manager.double(1)  # main.ts, Probe.studio

    def expect(name, predicate):
        end = time.monotonic() + 150
        while time.monotonic() < end:
            image = read_ppm(guest.capture(name, display=1))
            if predicate(image):
                return
            if 'USER_FAULT' in guest.text():
                break
            time.sleep(.2)
        raise AssertionError(name)

    expect("trust", lambda im: dialog_active(im, (144, 196), (512, 184)))
    screen.click(224, 348)  # Trust the external rad fixture before F5.
    expect("project", lambda im: dialog_active(im, (10, 33), (780, 510)))
    screen.move(714, 430)

    def visible(color):
        return lambda im: im[2].count(bytes.fromhex(color)) > 45

    def ink(im, y, start, end):
        return any(pixel(im, x, row) != bytes.fromhex("161f2c")
                   for row in range(y, y + 16) for x in range(start, end))

    # Click the method declaration in the gutter and use F9 on print.
    screen.click(136, 175)
    expect("method-breakpoint", visible("ff4866"))
    screen.chord("ctrl", "home")
    for _ in range(3):
        screen.key("down")
    screen.key("f9")
    expect("breakpoints", lambda im: im[2].count(bytes.fromhex("ff4866")) >= 140)
    screen.key("f5")
    amber = bytes.fromhex("685121")
    expect("method", lambda im: pixel(im, 550, 175) == amber and not visible("865411")(im))
    # Both std streams emit a long line. The breakpoint message is short.
    expect("streams", lambda im: sum(ink(im, y, 320, 390) for y in (432, 452, 472)) == 2)
    # Stop, Continue, Step Over, Into and Out occupy consecutive 30px slots.
    def toolbar_icons(im):
        def has(slot, color):
            left = 284 + slot * 30
            return any(pixel(im, x, y) == bytes.fromhex(color)
                       for x in range(left, left + 28) for y in range(62, 86))
        return (has(0, "ff6068") and has(1, "52d494")
                and all(has(i, "70baff") and has(i, "f1bf66") for i in (2, 3, 4)))

    expect("debug-icons", toolbar_icons)
    screen.click(328, 73)  # Continue
    expect("paused", lambda im: pixel(im, 550, 215) == amber and not visible("865411")(im))
    screen.key("home")
    screen.key("ret")
    expect("diverged", lambda im: visible("865411")(im) and pixel(im, 550, 377) == amber)
    screen.chord("ctrl", "g")
    type_text(guest, "count+\n")
    time.sleep(.8)
    guest.capture("bad-expression", display=1)
    type_text(guest, "count=5\n")
    time.sleep(.8)
    guest.capture("mutation", display=1)
    screen.click(358, 73)  # Step Over
    time.sleep(1)
    expect("step", lambda im: pixel(im, 156, 377) == amber and not ink(im, 452, 140, 205))
    screen.key("f5")
    time.sleep(1)
    # Only the mutation reaches the throw. Without it, Continue exits.
    expect("exception", lambda im: visible("865411")(im) and any(
        pixel(im, x, y) != bytes.fromhex("263447")
        for x in range(370, 394) for y in range(527, 537)))
    screen.click(300, 73)  # Stop occupies the original Run slot
    expect("stop", lambda im: not visible("865411")(im))
    screen.chord("ctrl", "f5")
    deadline = time.monotonic() + 150
    while time.monotonic() < deadline:
        data = data_snapshot(disk, out, 'saved.img', guest)
        if b"\n\n        print(count)" in read(data, "/home/user/Probe/main.ts"):
            break
        time.sleep(1)
    else:
        raise AssertionError("edit lost after Stop and rerun")
    # The last four rows are stderr, 1, Finished, then exit status.
    # Require the two short output lines and a longer status, so a save
    # alone or an immediate launch failure cannot pass.
    expect("rerun", lambda im: ink(im, 452, 125, 136) and not ink(im, 452, 138, 245)
           and ink(im, 472, 156, 180) and not ink(im, 472, 190, 245)
           and ink(im, 492, 230, 275))
    assert 'USER_FAULT' not in guest.text()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--accel", choices=("kvm", "tcg"), default="kvm")
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    disk = out / "live.img"
    shutil.copyfile(args.image, disk)
    stage(disk, out, "debug-run.ts")
    with Guest(4, "debugger", root=out, system_image=disk, graphics=True, ram=4096,
               accel=args.accel, graphics_size=(800, 600), debug_exit=False) as guest:
        verify(guest, disk, out)
    print(f"{args.accel} Studio debugger passed.")


if __name__ == "__main__":
    main()
