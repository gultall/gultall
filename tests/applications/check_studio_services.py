#!/usr/bin/env python3
"""Run synchronous and asynchronous services on a disposable normal desktop."""
import argparse
from pathlib import Path
import shutil

from tests.accounts.check_runas_administrator import command, wait_file
from tests.accounts.check_session_accounts import read
from tests.applications.check_file_manager import launch_terminal
from tests.applications.check_studio_forms import stage
from tests.desktop.check_desktop_shell import close_welcome
from tests.desktop.check_file_dialogs import active_application
from tests.desktop.check_launcher_helper import launcher
from tests.kernel.check_keyboard_line import Guest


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
    stage(disk, out, "services.mjs")
    with Guest(4, "services", root=out, system_image=disk, graphics=True, ram=4096,
               accel=args.accel, graphics_size=(800, 600), debug_exit=False) as guest:
        guest.wait("BOOT 1: kernel entry", timeout=90)
        guest.wait("init: automatic login admitted account=1000", timeout=120)
        screen = launcher(guest)
        close_welcome(guest, screen, "welcome")
        launch_terminal(screen)
        active_application(screen, (512, 312), "terminal")
        command(guest, "cd ~ && mkdir other && qjs --app services.mjs > saved && mv services.mjs moved.mjs"
                       " && qjs --app moved.mjs > restored && write services-ok yes")
        snapshot = wait_file(guest, disk, out, "/home/user/services-ok", b"yes", timeout=40)
        assert read(snapshot, "/home/user/saved") == b"files\nsaved\n"
        assert read(snapshot, "/home/user/restored") == b"moved\nrestored\n"
    print(f"{args.accel} Studio services passed.")


if __name__ == "__main__":
    main()
