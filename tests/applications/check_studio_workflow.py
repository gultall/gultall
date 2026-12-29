#!/usr/bin/env python3
"""Create, complete, repair, run and reopen a project on an unmodified Studio image."""

import argparse
import json
from pathlib import Path
import shutil
import time

from tests.accounts.check_session_accounts import debugfs, read
from tests.applications.check_file_manager import dialog_active
from tests.desktop.check_desktop_shell import close_welcome
from tests.desktop.check_find import origins
from tests.desktop.check_launcher_helper import launcher
from tests.desktop.check_locking import data_snapshot
from tests.desktop.check_terminal import type_text
from tests.kernel.check_graphics import button, mouse, pixel, read_ppm
from tests.kernel.check_keyboard_line import Guest


def verify(guest, disk, out):
    guest.wait("init: automatic login admitted account=1000", timeout=120)
    screen = launcher(guest)
    close_welcome(guest, screen, "welcome")

    def wait(name, predicate):
        deadline = time.monotonic() + 150
        while time.monotonic() < deadline:
            image = read_ppm(guest.capture(name, display=1))
            if result := predicate(image):
                return result
            if "USER_FAULT" in guest.text():
                break
            time.sleep(.15)
        raise AssertionError(name)

    def workspace(name):
        wait(name, lambda im: dialog_active(im, (10, 33), (780, 510)))

    def chooser(name):
        wait(name, lambda im: dialog_active(im, (160, 119), (480, 338)))

    screen.menu()
    type_text(guest, "app studio")
    time.sleep(.5)
    screen.click(299, 406)
    chooser("chooser")
    screen.key("ret")
    workspace("blank")

    # Collapse every side panel. Output already starts collapsed.
    for pos in [(101, 103), (772, 104), (772, 126)]:
        screen.click(*pos)
    screen.move(728, 481)
    header = bytes.fromhex("334963")
    wait("collapsed", lambda im: pixel(im, 12, 350) == header)
    for pos in [(24, 103), (772, 125), (772, 104)]:
        screen.click(*pos)
    screen.drag(88, 150, 184, 192)
    screen.drag(36, 184, 185, 263)
    guest.capture("design", display=1)
    screen.move(220, 277)
    for _ in range(2):
        mouse(guest, button(True), display=1)
        mouse(guest, button(False), display=1)
        time.sleep(.075)
    wait("handler", lambda im: pixel(im, 120, 145) == bytes.fromhex("70baff"))

    # Select three separate suggestions without invoking manual completion.
    selection = bytes.fromhex("225ea0")
    type_text(guest, "MessageBox.show(this, event.")
    for name, prefix, key in [("event", "for", "tab"), ("form", "textBox1", "ret"),
                              ("textbox", "text", "tab")]:
        wait(name, lambda im: im[2].count(selection) > 500)
        type_text(guest, prefix)
        screen.key(key)
        wait(name + "-accepted", lambda im: im[2].count(selection) < 500)
        if name != "textbox":
            type_text(guest, ".")

    type_text(guest, "Oops);")
    screen.chord("ctrl", "f7")
    error = bytes.fromhex("ff6675")
    wait("diagnostic", lambda im: im[2].count(error) > 75)
    screen.click(178, 440)
    type_text(guest, "text")
    wait("repaired", lambda im: error not in im[2])
    screen.key("home")

    def run(name, phrase):
        screen.move(720, 456)
        screen.key("f5")
        x, y = wait(name, lambda im: next((p for p in origins()
                                          if dialog_active(im, p, (400, 264))), None))
        screen.click(x + 112, y + 70)
        type_text(guest, phrase)
        screen.click(x + 112, y + 145)
        wait(name + "-message", lambda im: dialog_active(im, (x - 24, y + 76), (448, 112)))
        screen.key("ret")
        time.sleep(.4)
        screen.chord("alt", "f4")
        workspace(name + "-closed")

    run("running", "Hello, Studio!")
    screen.chord("ctrl", "o")
    chooser("open")
    screen.click(421, 190)
    time.sleep(.3)
    screen.key("ret")
    workspace("reopened")
    run("rerun", "Reopened")
    data = data_snapshot(disk, out, "saved.img", guest)
    root = "/home/user/Hello/"
    code = read(data, root + "forms/Form1.ts")
    design = json.loads(read(data, root + "forms/Form1.form.json"))
    assert len(design["bindings"]) == 1 and code.count(b"button1_click(") == 1
    assert b"MessageBox.show(this, event.form.textBox1.text);" in code, code
    package, _ = debugfs(data, "cat " + root + "build/Hello")
    assert package.startswith(b"GULTAPP!")
    assert "USER_FAULT" not in guest.text()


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
    with Guest(4, "workflow", root=out, system_image=disk, graphics=True,
               ram=4096, accel=args.accel, graphics_size=(800, 600), debug_exit=False) as guest:
        verify(guest, disk, out)
    print(f"{args.accel} Studio workflow passed.")


if __name__ == "__main__":
    main()
