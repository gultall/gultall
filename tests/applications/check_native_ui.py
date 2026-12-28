#!/usr/bin/env python3
"""Build and run hosted GUI examples on a disposable production image."""
import argparse
import json
from pathlib import Path
import shutil
import time

import expected_version
from tests.desktop.check_launcher_helper import launcher
from tests.kernel.check_keyboard_line import Guest
from tests.boot.check_startup import label_pixels
from tests.desktop.check_fonts import region
from tests.kernel.check_graphics import pixel
from tests.desktop.check_terminal import type_text
from tests.accounts.check_session_accounts import read
from tests.desktop.check_desktop_shell import close_welcome
from tests.accounts.check_runas_administrator import command, wait_file
from tests.applications.check_file_manager import dialog_active, launch_terminal, wait_dialog
from tests.desktop.check_file_dialogs import active_application, terminal_focus
from tests.desktop.check_icons_desktop import click


def terminal_controls(screen, terminal):
    x, y = terminal
    # Compare the same unlabelled portion of each tab's face.
    def face(im, index):
        return region(im, x + 8 + 136 * index, y + 28, 12, 14)

    first = screen.see("one-tab", lambda im: face(im, 0) != face(im, 1))
    active = face(first, 0)
    click(screen, (x + 240, y + 36), count=2)
    screen.see("new-tab", lambda im: face(im, 1) == active and face(im, 0) != active)
    screen.chord("ctrl", "shift", "w")
    screen.see("tab-closed", lambda im: face(im, 0) == active and face(im, 1) == face(first, 1))

    screen.chord("alt", "a")
    for _ in range(5):
        screen.key("down")
    screen.key("ret")
    x, y = wait_dialog(screen, terminal, (512, 312), (488, 218), "terminal-settings")
    # Right-click without focusing the field first. Select All, Cut, then undo.
    def has_text(im):
        return len(set(region(im, x + 35, y + 97, 110, 17))) > 12

    # Wait for the session preferences reply before sending the first click.
    screen.see("settings-ready", lambda im: len(set(region(im, x + 155, y + 145, 70, 19))) > 12)
    screen.see("font-original", has_text)
    def choose(offset):
        click(screen, (x + 220, y + 105), "right")
        screen.click(x + 244, y + 105 + offset)

    choose(12)
    screen.see("font-selected", lambda im: pixel(im, x + 52, y + 97) == bytes.fromhex("22549b"))
    choose(36)
    screen.see("font-cut", lambda im: not has_text(im))
    screen.chord("ctrl", "z")
    screen.see("font-undo", has_text)

    # Repeat without a frame observation between the two context commands.
    choose(12)
    choose(36)
    screen.see("font-rapid-cut", lambda im: not has_text(im))
    screen.chord("ctrl", "z")
    screen.see("font-rapid-undo", has_text)
    screen.key("esc")
    active_application(screen, (512, 312), "return-to-shell")


def windows(guest, screen, terminal, disk, out):
    """Exercise independent forms on the normal desktop through the public C API."""
    command(guest, "cd ~")
    command(guest, "clang /usr/share/examples/windows.c /lib/libgultall_ui.so.1 "
                   "-o windows 2> errors && write windows-ready yes")
    wait_file(guest, disk, out, "/home/user/windows-ready", b"yes", timeout=180)
    command(guest, "./windows > result && write windows-ok yes")

    # The only preceding windows are Welcome and Terminal. All four new
    # windows fit at their native cascade positions on the 800x600 desktop.
    x, y = terminal
    first, second, find, tool = [(x + step * 56, y + step * 56) for step in range(1, 5)]
    size = (208, 112)
    tx, ty = tool
    opened = screen.see("group-open", lambda im: dialog_active(im, find, size)
                        and pixel(im, tx, ty - 24) == bytes.fromhex("394d65"))
    # Compare a part of the toolbox below Terminal to distinguish hiding
    # a tool from merely moving it behind the active application.
    def toolbox(im):
        return region(im, tx, ty + 96, 100, 10)

    screen.key("x")
    screen.click(x + 12, y - 12)
    screen.see("group-hidden", lambda im: dialog_active(im, terminal, (512, 312))
               and toolbox(im) != toolbox(opened))
    screen.chord("alt", "tab")
    screen.see("group-restored", lambda im: dialog_active(im, find, size)
               and toolbox(im) == toolbox(opened))
    screen.key("y")

    # Minimize Find while its siblings keep the toolbox visible. Returning
    # via Find's task must restore Find even though the tool took focus.
    screen.click(find[0] + size[0] - 82, find[1] - 12)
    screen.see("find-minimized", lambda im: dialog_active(im, tool, size))
    screen.click(x + 12, y - 12)
    screen.see("terminal-active", lambda im: dialog_active(im, terminal, (512, 312)))
    screen.chord("alt", "tab")
    screen.see("find-restored", lambda im: dialog_active(im, find, size))

    screen.click(tx + 16, ty - 12)
    screen.see("tool-active", lambda im: dialog_active(im, tool, size))
    screen.key("u")
    screen.chord("alt", "tab")
    screen.see("tool-hidden", lambda im: dialog_active(im, terminal, (512, 312)))
    screen.chord("alt", "tab")
    screen.see("tool-restored", lambda im: dialog_active(im, tool, size))
    screen.key("v")

    # Close the original group member from a callback while the key-up
    # event is pending. The other instances must still receive input.
    for name, position, key in (("first", first, "a"), ("second", second, "b")):
        screen.click(position[0] + 16, position[1] - 12)
        screen.see(name + "-active", lambda im: dialog_active(im, position, size))
        screen.key(key)
        screen.key("tab")
        screen.key("ret")
        screen.see(name + "-closed", lambda im: not dialog_active(im, position, size))
    screen.click(find[0] + 16, find[1] - 12)
    screen.see("find-alone", lambda im: dialog_active(im, find, size))
    screen.key("z")
    screen.chord("alt", "f4")
    snapshot = wait_file(guest, disk, out, "/home/user/windows-ok", b"yes")
    assert read(snapshot, "/home/user/result") == b"2 x\n2 xy\n3 u\n3 uv\n0 a\n1 b\n2 xyz\n"
    terminal_focus(screen, terminal)


def canvas(guest, screen, terminal, disk, out):
    command(guest, "cd ~")
    command(guest, "cp /usr/share/examples/canvas.ts . && "
                   "qjs /usr/share/typescript/bootstrap.mjs canvas.ts 2> errors && write canvas-ready yes")
    wait_file(guest, disk, out, "/home/user/canvas-ready", b"yes", timeout=180)
    command(guest, "qjs --app canvas.js 2> errors && write canvas-ok yes")
    x, y = active_application(screen, (320, 192), "canvas-open")
    u, v = x + 8, y + 32
    base = bytes.fromhex("102030")
    red = bytes.fromhex("ee5522")
    blue = bytes.fromhex("2255ee")
    first = screen.see("canvas-first", lambda im: pixel(im, u+300, v+100) == red)
    for dy in range(1, 32):
        for dx in range(38):
            expected = base
            if 10 <= dx < 36 and 10 <= dy < 28:
                expected = bytes.fromhex("ffad22" if dy == 18 else "47af92")
            assert pixel(first, u+dx, v+dy) == expected, (dx, dy)
    assert pixel(first, u+40, v+10) == bytes.fromhex("ff0000")
    assert pixel(first, u+41, v+10) == base
    assert pixel(first, u-1, v+10) != base
    assert len(set(region(first, u+10, v+32, 60, 24))) > 10
    screen.chord("alt", "tab")
    screen.see("canvas-covered", lambda im: dialog_active(im, terminal, (512,312)))
    screen.chord("alt", "tab")
    screen.see("canvas-revealed", lambda im: region(im, u, v, 304, 104) == region(first, u, v, 304, 104))
    screen.drag(x+322, y+194, x+402, y+254)
    resized = screen.see("canvas-resized", lambda im: pixel(im, u+380, v+160) == red)
    assert region(resized, u, v, 80, 60) == region(first, u, v, 80, 60)
    screen.drag(u+60, v+60, u+60, v+172)
    screen.see("canvas-captured", lambda im: pixel(im, u+380, v+160) == blue)
    screen.key("tab")
    screen.see("canvas-tab", lambda im: pixel(im,u,v) == base)
    screen.key("ret")
    wait_file(guest, disk, out, "/home/user/canvas-ok", b"yes")
    terminal_focus(screen, terminal)


def verify(guest, disk, out, windows_only=False, canvas_only=False):
    guest.wait("BOOT 1: kernel entry", timeout=90)
    label_pixels(guest.capture("version", display=0), expected_version.LABEL, 181)
    guest.wait("init: automatic login admitted account=1000", timeout=120)
    screen = launcher(guest)
    close_welcome(guest, screen, "welcome")
    launch_terminal(screen)
    terminal = active_application(screen, (512, 312), "terminal")
    if canvas_only:
        return canvas(guest, screen, terminal, disk, out)
    if windows_only:
        return windows(guest, screen, terminal, disk, out)
    screen.menu()
    type_text(guest, "term")
    screen.chord("ctrl", "a")
    click(screen, (103, screen.main + 19), "right")
    time.sleep(.4)
    guest.capture("launcher-context", display=1)
    screen.click(138, screen.main + 55)
    time.sleep(.3)
    guest.capture("launcher-cut", display=1)
    screen.chord("ctrl", "z")
    time.sleep(.3)
    guest.capture("launcher-undo", display=1)
    screen.chord("ctrl", "a")
    type_text(guest, "test")
    screen.chord("ctrl", "a")
    screen.chord("ctrl", "v")
    time.sleep(.3)
    guest.capture("launcher-paste", display=1)
    screen.key("esc")
    terminal_focus(screen, terminal)
    type_text(guest, "write ~/launcher-copy ")
    screen.chord("ctrl", "shift", "v")
    time.sleep(.5)
    screen.key("ret")
    wait_file(guest, disk, out, "/home/user/launcher-copy", b"term")
    terminal_controls(screen, terminal)
    command(guest, "sleep 4 && write ~/first-ready yes")
    screen.chord("ctrl", "shift", "t")
    time.sleep(.8)
    command(guest, "write ~/second-ready yes")
    wait_file(guest, disk, out, "/home/user/second-ready", b"yes")
    guest.capture("tabs", display=1)
    screen.click(terminal[0]+40, terminal[1]+36)
    wait_file(guest, disk, out, "/home/user/first-ready", b"yes")
    screen.chord("ctrl", "tab")
    time.sleep(.3)
    screen.chord("ctrl", "shift", "w")
    time.sleep(.5)
    screen.chord("ctrl", "shift", "n")
    time.sleep(1)
    other = active_application(screen, (512, 312), "other")
    assert other != terminal
    command(guest, "write ~/window-ready yes")
    wait_file(guest, disk, out, "/home/user/window-ready", b"yes")
    screen.chord("alt", "f4")
    terminal_focus(screen, terminal)
    command(guest, "cd ~ && fetch > release && cat /sys/summary > summary")
    for source, program in (("form", "greeting"), ("lanterns", "lanterns")):
        command(guest, f"cp /usr/share/examples/{source}.c .")
        command(guest, f"clang -g -O0 {source}.c /lib/libgultall_ui.so.1 -o {program} "
                       f"2> {program}-errors && write {program}-ready yes")
        snapshot = wait_file(guest, disk, out, f"/home/user/{program}-ready", b"yes", timeout=120)
        assert expected_version.RELEASE.encode() in read(snapshot, "/home/user/release")
        assert json.loads(read(snapshot, "/home/user/summary"))["kernel_release"] == expected_version.RELEASE
        print(program, "built", flush=True)
    command(guest, "./greeting > result")
    x, y = active_application(screen, (320, 192), "greeting")
    type_text(guest, "maple")
    for key in ("tab", "spc", "tab", "ret"):
        screen.key(key)
    time.sleep(.4)
    guest.capture("keyboard", display=1)
    screen.drag(x+322, y+194, x+404, y+254)
    time.sleep(.4)
    guest.capture("resized", display=1)
    screen.click(x+55, y+114)
    screen.click(x+330, y+218)
    screen.chord("alt", "a")
    screen.key("ret")
    time.sleep(.3)
    guest.capture("about", display=1)
    screen.key("esc")
    screen.chord("alt", "f4")
    terminal_focus(screen, terminal)
    wait_file(guest, disk, out, "/home/user/result", b"Hello, maple\nmaple\n")
    command(guest, "./lanterns")
    x, y = active_application(screen, (274, 270), "lanterns")
    screen.key("spc")
    screen.click(x+135, y+136)
    screen.click(x+135, y+186)
    time.sleep(.5)
    guest.capture("win", display=1)
    screen.chord("alt", "f4")
    terminal_focus(screen, terminal)
    command(guest, "controls")
    x, y = active_application(screen, (384, 260), "controls")
    # Hosted commands use the same nested navigation as desktop apps.
    def status(im):
        return region(im, x+16, y+222, 300, 25)

    before = screen.see("controls-ready", lambda im: len(set(status(im))) > 12)
    screen.chord("ctrl", "d")
    checked = screen.see("controls-check", lambda im: status(im) != status(before))
    screen.chord("ctrl", "u")
    summer = screen.see("controls-summer", lambda im: status(im) != status(checked))
    screen.chord("alt", "v")
    screen.key("down")
    screen.key("right")
    time.sleep(.3)
    guest.capture("controls-nested", display=1)
    screen.key("ret")
    screen.see("controls-spring", lambda im: status(im) != status(summer))
    screen.click(x+185, y+49)
    screen.click(x+210, y+89)
    time.sleep(.3)
    guest.capture("choices", display=1)
    screen.key("esc")
    screen.chord("alt", "f4")
    terminal_focus(screen, terminal)

    # In an opted-out form Enter on the first App item must return to
    # the shell. With the default About item this would open a modal.
    command(guest, "cp /usr/share/examples/controls.c .")
    command(guest, "clang -DOMIT_ABOUT controls.c /lib/libgultall_ui.so.1 -o minimal "
                   "&& write minimal-ready yes")
    wait_file(guest, disk, out, "/home/user/minimal-ready", b"yes", timeout=120)
    command(guest, "./minimal && write minimal-exited yes")
    active_application(screen, (384, 260), "opt-out")
    screen.chord("alt", "a")
    time.sleep(.3)
    guest.capture("exit-only", display=1)
    screen.key("ret")
    wait_file(guest, disk, out, "/home/user/minimal-exited", b"yes")
    terminal_focus(screen, terminal)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--accel", choices=("kvm", "tcg"), default="kvm")
    parser.add_argument("--windows", action="store_true", help="exercise the multi-window pump and tools")
    parser.add_argument("--canvas", action="store_true", help="exercise Canvas clipping and pointer capture")
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    disk = out / "live.img"
    shutil.copyfile(args.image, disk)
    with Guest(4, "forms", root=out, system_image=disk, graphics=True, ram=4096,
               accel=args.accel, graphics_size=(800, 600), debug_exit=False) as guest:
        verify(guest, disk, out, args.windows, args.canvas)
    if args.canvas:
        print(f"{args.accel} Canvas and Button passed.")
        return
    if args.windows:
        print(f"{args.accel} multi-window example passed.")
        return
    print(f"{args.accel} native examples ran. Inspect keyboard, resized, about and win captures.")


if __name__ == "__main__":
    main()
