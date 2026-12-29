#!/usr/bin/env python3
"""Exercise QuickJS form dispatch over the production desktop and keyboard."""
import argparse
from pathlib import Path
import shutil
import subprocess

import disk_layout
from gultall import acl_value
from tests.accounts.check_runas_administrator import command, wait_file
from tests.accounts.check_runas_corrections import account_ids
from tests.accounts.check_session_accounts import read
from tests.applications.check_file_manager import dialog_active, launch_terminal, wait_dialog
from tests.desktop.check_desktop_shell import close_welcome
from tests.desktop.check_file_dialogs import active_application, terminal_focus
from tests.desktop.check_launcher import replace_partition
from tests.desktop.check_launcher_helper import launcher
from tests.kernel.check_keyboard_line import Guest
from tests.kernel.check_graphics import button, mouse, pixel


def stage(disk, out, name="forms.mjs"):
    with disk.open("rb") as stream:
        data = disk_layout.read_layout(stream).parts[2]
    volume = disk_layout.extract_partition(disk, data, out / "data.ext4")
    acl = out / "fixture.acl"
    acl.write_bytes(acl_value(False, 0o644, owner=account_ids(volume)["user"].bytes))
    fixture = Path(__file__).parent / "fixtures" / name
    path = "/home/user/" + name
    script = f'write "{fixture}" {path}\nea_set -f "{acl}" {path} trusted.gultall.acl\n'
    subprocess.run(["debugfs", "-w", "-f", "-", volume], input=script, text=True,
                   check=True, capture_output=True)
    assert read(volume, path) == fixture.read_bytes()
    replace_partition(disk, data, volume)
    volume.unlink()


def verify(guest, disk, out):
    guest.wait("BOOT 1: kernel entry", timeout=90)
    guest.wait("init: automatic login admitted account=1000", timeout=120)
    screen = launcher(guest)
    close_welcome(guest, screen, "welcome")
    launch_terminal(screen)
    terminal = active_application(screen, (512, 312), "terminal")
    command(guest, "cd ~ && qjs --app forms.mjs > result && write forms-ok yes")
    x, y = terminal
    first, find = (x + 56, y + 56), (x + 168, y + 168)
    size, box = (208, 112), (448, 112)
    dialog = wait_dialog(screen, find, size, box, "destructive")
    screen.click(first[0] + 14, first[1] - 12)
    screen.see("first", lambda im: dialog_active(im, first, size))
    screen.key("a")
    screen.click(dialog[0] + 410, dialog[1] - 12)
    screen.see("dialog", lambda im: dialog_active(im, dialog, box))
    screen.key("esc")
    wait_dialog(screen, find, size, (264, 136), "parent")
    screen.key("esc")
    wait_dialog(screen, find, size, box, "confirm")
    screen.key("ret")
    snapshot = wait_file(guest, disk, out, "/home/user/forms-ok", b"yes")
    assert read(snapshot, "/home/user/result") == b"forms passed\n"
    terminal_focus(screen, terminal)


def verify_palette(guest, disk, out):
    guest.wait("BOOT 1: kernel entry", timeout=90)
    guest.wait("init: automatic login admitted account=1000", timeout=120)
    screen = launcher(guest)
    close_welcome(guest, screen, "welcome")
    launch_terminal(screen)
    terminal = active_application(screen, (512, 312), "terminal")
    command(guest, "cd ~ && qjs --app palette.mjs > result 2> errors && write palette-ok yes")
    x, y = active_application(screen, (420, 296), "palette")

    def resized(dx, dy):
        # Sample the straight top and bottom rims of the anchored native Done button.
        cx = x + 296 + dx + 45
        top = y + 259 + dy
        screen.see(f"palette-{dx}", lambda im: (
            pixel(im, cx, top) == bytes.fromhex("8599b0")
            and pixel(im, cx, top + 25) == bytes.fromhex("536980")
        ))

    resized(0, 0)
    screen.drag(x+422, y+298, x+482, y+338)
    resized(60, 40)
    screen.drag(x+482, y+338, x+422, y+298)
    resized(0, 0)
    for key in ("a", "ret", "b"):
        screen.key(key)
    screen.chord("shift", "left")
    for key in ("c", "ret", "d", "tab", "x", "tab", "spc", "right", "tab", "end"):
        screen.key(key)
    screen.move(x+234, y+76)
    mouse(guest, button(True, "wheel-up"), button(False, "wheel-up"), display=1)
    screen.click(x+310, y+148)
    screen.click(x+250, y+196)
    for key in ("tab", "right", "tab", "spc", "tab", "right", "tab", "tab", "tab", "ret"):
        screen.key(key)
    snapshot = wait_file(guest, disk, out, "/home/user/palette-ok", b"yes")
    assert read(snapshot, "/home/user/result") == b"palette passed\n"
    terminal_focus(screen, terminal)


def verify_gallery(guest, disk, out):
    guest.wait("BOOT 1: kernel entry", timeout=90)
    guest.wait("init: automatic login admitted account=1000", timeout=120)
    screen = launcher(guest)
    close_welcome(guest, screen, "welcome")
    launch_terminal(screen)
    terminal = active_application(screen, (512, 312), "terminal")
    command(guest, "cd ~ && qjs --app gallery.mjs --test > result 2> errors && write gallery-ok yes")
    size = (600, 392)
    position = active_application(screen, size, "gallery")
    for key in ("f9", "spc", "end", "esc", "f10", "spc", "end", "esc"):
        screen.key(key)
    for key in ("f5", "f6", "f7"):
        screen.key(key)
        wait_dialog(screen, position, size, (520, 352), "choose-" + key)
        screen.key("esc")
        screen.see("cancel-" + key, lambda im: dialog_active(im, position, size))
    screen.key("f8")
    snapshot = wait_file(guest, disk, out, "/home/user/gallery-ok", b"yes")
    assert read(snapshot, "/home/user/result") == b"gallery passed\n"
    terminal_focus(screen, terminal)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("image", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--accel", choices=("kvm", "tcg"), default="kvm")
    examples = parser.add_mutually_exclusive_group()
    examples.add_argument("--palette", action="store_true")
    examples.add_argument("--gallery", action="store_true")
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    disk = out / "live.img"
    shutil.copyfile(args.image, disk)
    name, test = ("forms.mjs", verify)
    if args.palette:
        name, test = ("palette.mjs", verify_palette)
    if args.gallery:
        name, test = ("gallery.mjs", verify_gallery)
    stage(disk, out, name)
    with Guest(4, "forms", root=out, system_image=disk, graphics=True, ram=4096,
               accel=args.accel, graphics_size=(800, 600), debug_exit=False) as guest:
        test(guest, disk, out)
    print(f"{args.accel} Studio forms passed.")


if __name__ == "__main__":
    main()
