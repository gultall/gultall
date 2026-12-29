#!/usr/bin/env python3
"""Navigate two genuine TypeScript diagnostics in the installed Studio and repair both."""

import argparse
from pathlib import Path
import shutil
import time

from tests.accounts.check_runas_administrator import command
from tests.accounts.check_session_accounts import debugfs, read
from tests.applications.check_file_manager import dialog_active, launch_terminal
from tests.applications.check_studio_forms import stage
from tests.desktop.check_desktop_shell import close_welcome
from tests.desktop.check_file_dialogs import active_application
from tests.desktop.check_find import origins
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
    command(guest, "cd ~ && rad new Probe && cat diagnostics.ts >> Probe/main.ts && "
            "cat diagnostics.ts >> Probe/forms/Document.ts && app-studio Probe")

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
    screen.key("f12")
    screen.see("code", lambda im: pixel(im, 120, 145) == bytes.fromhex("70baff"))
    screen.chord("ctrl", "f7")
    # Output begins at client y=510-22-90. Sample the left padding of rows
    # to avoid depending on the width of any individual diagnostic label.
    selected = bytes.fromhex("22549b")
    marked = bytes.fromhex("ff6675")
    expect("check", lambda im: pixel(im, 121, 440) == selected)
    screen.key("down")
    screen.see("second", lambda im: pixel(im, 121, 460) == selected)
    screen.key("ret")
    # The gutter marker occupies 50 pixels. Require the squiggle too.
    expect("keyboard", lambda im: im[2].count(marked) > 75)
    screen.key("1")
    screen.see("one-fixed", lambda im: marked not in im[2])
    screen.key("f5")
    expect("build-error", lambda im: pixel(im, 121, 440) == selected)
    screen.click(178, 440)
    expect("pointer", lambda im: im[2].count(marked) > 75)
    screen.key("2")
    screen.see("fixed", lambda im: marked not in im[2])
    screen.key("f5")
    expect("running", lambda im: any(dialog_active(im, (x, y), (400, 240))
                                     for x, y in origins()))
    # A copied partition can lag the running guest's rename by a journal
    # checkpoint. Wait for the published package before reading source bytes.
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        data = data_snapshot(disk, out, 'saved.img', guest)
        package, _ = debugfs(data, 'cat /home/user/Probe/build/Probe')
        if package.startswith(b'GULTAPP!'):
            break
        time.sleep(.5)
    else:
        raise AssertionError("package not visible after build")
    originals = [read(data, '/home/user/Probe/' + path) for path in ('main.ts', 'forms/Document.ts')]
    assert all(b'badName' not in source for source in originals)
    assert all(any(f'\t"🐝", {number},'.encode() in source for source in originals)
               for number in (1, 2))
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
    stage(disk, out, "diagnostics.ts")
    with Guest(4, "diagnostics", root=out, system_image=disk, graphics=True, ram=4096,
               accel=args.accel, graphics_size=(800, 600), debug_exit=False) as guest:
        verify(guest, disk, out)
    print(f"{args.accel} Studio diagnostics passed.")


if __name__ == "__main__":
    main()
