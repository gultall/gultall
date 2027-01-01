#!/usr/bin/env python3
"""Create, complete, repair, run and reopen a project on an unmodified Studio image."""

import argparse
import json
from pathlib import Path
import shutil
import time

from tests.accounts.check_session_accounts import debugfs, read
from tests.applications.check_file_manager import dialog_active, launch_terminal, wait_dialog
from tests.desktop.check_desktop_shell import close_welcome
from tests.desktop.check_find import origins
from tests.desktop.check_launcher_helper import launcher
from tests.desktop.check_locking import data_snapshot
from tests.desktop.check_terminal import type_text
from tests.kernel.check_graphics import button, mouse, pixel, read_ppm
from tests.kernel.check_keyboard_line import Guest


def verify_appearance(guest, disk, out, screen, wait, workspace):
    def click(x, y):
        screen.click(x, y)
        time.sleep(.5)

    def property_dialog(y, name):
        click(665, y)
        click(773, 508)
        return wait_dialog(screen, (10, 33), (780, 510), (390, 344), name)

    # Expand Properties, edit a system default and exercise both native choosers.
    time.sleep(1)
    click(772, 104)
    x, y = property_dialog(456, "color")
    click(x + 287, y + 51)
    screen.chord("ctrl", "a")
    type_text(guest, "0x304560")
    click(x + 230, y + 284)
    workspace("colored")
    x, y = property_dialog(317, "font")
    click(x + 287, y + 51)
    screen.chord("ctrl", "a")
    type_text(guest, "18")
    click(x + 21, y + 90)
    click(x + 230, y + 284)
    workspace("font-changed")

    # Collapse the first four toolbox categories to reveal Containers.
    for y in (124, 146, 168, 190):
        click(46, y)
    screen.drag(36, 272, 160, 185)
    time.sleep(1)
    click(344, 195)
    screen.key("f2")
    x, y = wait_dialog(screen, (10, 33), (780, 510), (440, 370), "rename")
    click(x + 84, y + 214)
    screen.chord("ctrl", "a")
    type_text(guest, "Advanced")
    click(x + 300, y + 307)
    workspace("renamed")
    click(46, 124)
    screen.drag(35, 188, 188, 241)
    time.sleep(1)
    guest.capture("child", display=1)

    def check_pages(name):
        def locate(im):
            # The shell constrains lower cascade positions above the taskbar.
            candidates = [(x, min(y, im[1] - 44 - 264 - 5)) for x, y in origins()]
            return next((p for p in candidates if dialog_active(im, p, (400, 264))), None)

        x, y = wait(name, locate)
        bg = bytes.fromhex("304560")
        accent = bytes.fromhex("22549b")
        wait(name + "-initial", lambda im: pixel(im, x + 35, y + 62) == accent
             and pixel(im, x + 350, y + 180) == bg)
        click(x + 194, y + 66)
        wait(name + "-advanced", lambda im: pixel(im, x + 35, y + 62) == bg
             and pixel(im, x + 57, y + 118) != bg)
        screen.chord("alt", "f4")

    screen.key("f5")
    check_pages("styled")
    workspace("after-f5")
    launch_terminal(screen)
    # Wait for the shell to start accepting keys after the frame appears.
    time.sleep(2)
    type_text(guest, "cd ~ && rad build Hello --release --output ./Portable && ./Portable\n")
    check_pages("standalone")
    data = data_snapshot(disk, out, "saved.img", guest)
    root = "/home/user/Hello/"
    design = json.loads(read(data, root + "forms/Form1.form.json"))
    assert design["appearance"] == {"background": 0x304560, "fontSize": 18, "bold": True}
    tabs = design["children"][0]
    assert tabs["properties"]["items"][1] == "Advanced"
    assert tabs["properties"]["selectedIndex"] == 0
    assert tabs["children"][0]["properties"]["page"] == 1
    assert "USER_FAULT" not in guest.text()


def verify(guest, disk, out, appearance):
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
    if appearance:
        return verify_appearance(guest, disk, out, screen, wait, workspace)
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
    def picker(name):
        wait(name, lambda im: dialog_active(im, (75, 93), (650, 390)))
    picker("open")
    screen.key("esc")
    workspace("cancelled")
    screen.chord("ctrl", "o")
    picker("open-again")
    # Use the same filename field as Editor and Paint.
    screen.click(255, 403)
    screen.chord("ctrl", "a")
    type_text(guest, "Hello.studio\n")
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
    parser.add_argument("--appearance", action="store_true")
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    disk = out / "live.img"
    shutil.copyfile(args.image, disk)
    with Guest(4, "workflow", root=out, system_image=disk, graphics=True,
               ram=4096, accel=args.accel, graphics_size=(800, 600), debug_exit=False) as guest:
        verify(guest, disk, out, args.appearance)
    print(f"{args.accel} Studio workflow passed.")


if __name__ == "__main__":
    main()
