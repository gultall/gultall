#!/usr/bin/env python3
"""Exercise installed runtimes and the registered format handler on a live image."""

import argparse
from pathlib import Path
import shutil
import subprocess
import time

import expected_version
import disk_layout
import gultall
from tests.desktop.check_launcher_helper import launcher
from tests.kernel.check_keyboard_line import Guest
from tests.boot.check_startup import label_pixels
from tests.desktop.check_terminal import type_text
from tests.accounts.check_session_accounts import debugfs, read
from tests.desktop.check_launcher import opaque_points, replace_partition
from tests.desktop.check_desktop_shell import close_welcome
from tests.accounts.check_runas_administrator import command, wait_file
from tests.accounts.check_runas_corrections import account_ids
from tests.desktop.check_crashes import verify_version
from tests.desktop.check_file_dialogs import active_application
from tests.languages import packages
from tests.languages.check_toolchain import check_lua_terminal, terminal_session
from tests.applications.check_highlighting import KEYWORD

HOME = "/home/user"
CASES = {"lua": b"M48a Lua PASS", "quickjs": b"M48a QuickJS PASS",
         "typescript": b"TypeScript PASS", "debugger": b"Debugger PASS",
         "micropython": b"M48a MicroPython PASS", "format": b"format_probe: PASS"}


def stage(disk, out, cases):
    with disk.open("rb") as stream:
        part = disk_layout.read_layout(stream).parts[2]
    data = disk_layout.extract_partition(disk, part, out / "data.ext4")
    if set(cases) <= {"packages", "package-ui"}:
        # Remove development entry points on the disposable target, retaining
        # the installed native runtime, system controls and shared libraries.
        with disk.open("rb") as stream:
            root = disk_layout.read_layout(stream).parts[1]
        volume = disk_layout.extract_partition(disk, root, out / "runtime.ext4")
        for path in ("/bin/qjs", "/bin/clang", "/usr/share/typescript/typescript.js"):
            subprocess.run(["debugfs", "-w", "-R", "rm " + path, volume], check=True)
            assert not debugfs(volume, "stat " + path)[0]
        replace_partition(disk, root, volume)
    accounts = account_ids(data)
    files = {}
    commands = []
    for case in cases:
        if case in ("packages", "package-ui"):
            sources = packages.fixtures(out) if case == "packages" else [packages.ui_fixture(out)]
            owner = "user"
            mode = 0o700
        elif case == "format":
            sample = out / "format-test"
            sample.write_bytes(b"M48a sample\n")
            sources = [sample]
            owner = "Administrator"
            mode = 0o700
        else:
            sources = sorted((gultall.ROOT / "tools/fixtures/interpreters" / case).iterdir())
            if case == "studio":
                sources.extend(sorted((gultall.ROOT / "userspace/studio").glob("*.ts")))
                sources.append(gultall.ROOT / "userspace/typescript/compiler.mjs")
                sources.append(gultall.ROOT / "userspace/typescript/instrument.mjs")
            owner = "user"
            mode = 0o644
        acl = out / f"{owner}-{mode}.acl"
        acl.write_bytes(gultall.acl_value(False, mode, owner=accounts[owner].bytes))
        for source in sources:
            if not source.is_file():
                continue
            path = f"/home/{owner}/{source.name}"
            assert path not in files, path
            files[path] = source
            commands += [f'write "{source}" {path}',
                         f'set_inode_field {path} mode 0100{mode:o}',
                         f'ea_set -f "{acl}" {path} trusted.gultall.acl']
    subprocess.run(["debugfs", "-w", "-f", "-", data], check=True,
                   input="\n".join(commands) + "\n", text=True, capture_output=True)
    for path, source in files.items():
        assert read(data, path) == source.read_bytes(), path
    replace_partition(disk, part, data)


def edit_script(guest, screen, disk, out):
    command(guest, "cd ~ && echo 'return 47' > edited.lua && editor edited.lua")
    active_application(screen, (512, 284), "editing")
    # Wait for Editor to actually read and highlight the source before typing.
    screen.see("lua-ready", lambda im: im[2].count(KEYWORD) >= 3)
    screen.chord("ctrl", "a")
    type_text(guest, "return 48")
    screen.chord("ctrl", "s")
    wait_file(guest, disk, out, f"{HOME}/edited.lua", b"return 48")
    guest.capture("saved", display=1)
    screen.chord("alt", "f4")
    active_application(screen, (512, 308), "terminal-again")
    time.sleep(.5)  # Allow shell to resume after the foreground job exits.
    command(guest, "lua -e 'print(dofile(\"edited.lua\"))' > edited-result")
    wait_file(guest, disk, out, f"{HOME}/edited-result", b"48")


def exercise(guest, disk, out, cases):
    guest.wait("BOOT 1: kernel entry", timeout=90)
    label_pixels(guest.capture("version", display=0), expected_version.LABEL, 181)
    guest.wait("init: automatic login admitted account=1000", timeout=120)
    screen = launcher(guest)
    close_welcome(guest, screen, "welcome")
    row = screen.search("terminal", opaque_points(gultall.ROOT / "assets/icons/terminal.png"))
    screen.click(260, row + 12)
    active_application(screen, (512, 308), "terminal")
    time.sleep(.5)  # Terminal creates its window before the shell starts.
    verify_version(guest, disk, out, HOME, expected_version.LABEL, expected_version.RELEASE)

    def check(name, invocation, marker, *, admin=False, timeout=180):
        command(guest, f"cd ~ && {invocation} > {name}.log 2> {name}.err "
                       f"|| write {name}.failed yes && write {name}.done yes")
        if admin:
            guest.wait("init: trusted runas prompt ready", timeout=30)
            command(guest, "password")
        if name == "rad":
            wait_file(guest, disk, out, f"{HOME}/shown", b"yes", timeout=180)
            x, y = active_application(screen, (400, 240), "rad-blank")
            screen.click(x + 44, y + 48)
        snapshot = wait_file(guest, disk, out, f"{HOME}/{name}.done", b"yes", timeout=timeout)
        log = read(snapshot, f"{HOME}/{name}.log")
        errors = read(snapshot, f"{HOME}/{name}.err")
        (out / f"{name}.log").write_bytes(log)
        (out / f"{name}.err").write_bytes(errors)
        failed, _ = debugfs(snapshot, f"cat {HOME}/{name}.failed")
        assert not failed and marker in log.splitlines(), (name, log, errors)
        print(log.decode(), flush=True)

    for case in cases:
        if case == "rad":
            from tests.applications.check_file_manager import Manager
            from tests.applications.check_folder_actions import preference
            from tests.kernel.check_graphics import button, mouse
            check(case, "shell run-rad.sh", b"Rad PASS", timeout=420)
            manager = Manager(screen)
            manager.go(HOME + "/BrowsePolicy", 1, "rad-parent")
            manager.double(0)
            manager.wait_rows("rad-never-browses", 2)
            screen.chord("alt", "f4")
            preference(guest, "always")
            manager = Manager(screen)
            manager.go(HOME + "/BrowsePolicy", 1, "rad-context")
            x, y = manager.row_point(0)
            screen.move(manager.x + x, manager.y + y)
            mouse(guest, button(True, "right"), display=1)
            mouse(guest, button(False, "right"), display=1)
            screen.key("ret")
            manager.wait_rows("rad-open-contents", 2)
            screen.chord("alt", "f4")
            preference(guest, "never")
        elif case == "package-ui":
            check(case, "./window-package", b"Package window PASS")
        elif case == "packages":
            from tests.applications.check_file_manager import Manager
            check(case, "shell run-packages.sh", b"Packages PASS")
            manager = Manager(screen)
            manager.go(HOME + "/folder", 1)
            manager.double(0)
            wait_file(guest, disk, out, HOME + "/opened", b"opened")
            screen.chord("alt", "f4")
        elif case == "format":
            check("denied", "/bin/format_probe denied", b"format_probe: denied PASS")
            check(case, "runas Administrator /bin/format_probe", CASES[case], admin=True)
        else:
            if case == "lua":
                edit_script(guest, screen, disk, out)
            check(case, f"shell run-{case}.sh",
                  b"Studio PASS" if case == "studio" else CASES[case])
            if case == "lua":
                check_lua_terminal(guest, disk, out)
            elif case == "quickjs":
                repl = terminal_session(guest, disk, out, "qjs-repl", "qjs", "6*8x\b")
                assert repl == b"qjs> 48\nqjs> \n", repl
            elif case == "micropython":
                repl = terminal_session(guest, disk, out, "mpy-repl", "micropython",
                                        "6*8x\b", "input()", "second")
                assert repl.startswith(b"MicroPython ") and repl.endswith(b">>> 48\n>>> 'second'\n>>> "), repl
                mixed = terminal_session(guest, disk, out, "mpy-mixed", "micropython mpy_stdin.py",
                                         "onex\b", "twox\b", "threex\b")
                assert mixed == b"Mixed stdin OK\n", mixed
    assert "USER_FAULT" not in guest.text()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", type=Path,
                        help="defaults to build/m48a-probe.img for format checks, otherwise the standard image")
    parser.add_argument("--output", type=Path, default=gultall.BUILD / "m48a-qualification")
    parser.add_argument("--accel", choices=("kvm", "tcg"), default="kvm")
    parser.add_argument("--only", choices=[*CASES, "rad", "studio", "packages", "package-ui"], action="append")
    args = parser.parse_args()
    cases = args.only or CASES
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    disk = out / "live.img"
    image = args.image
    if image is None and "format" in cases:
        image = gultall.BUILD / "m48a-probe.img"
        if not image.is_file():
            parser.error("build the test launcher first with GULTALL_INTERPRETERS_TESTS=1 "
                         "python3 tools/gultall.py build --system --system-image build/m48a-probe.img")
    shutil.copyfile(image or gultall.SYSTEM_IMAGE, disk)
    stage(disk, out, cases)
    with Guest(4, "runtimes", root=out, system_image=disk, graphics=True, ram=4096,
               accel=args.accel, graphics_size=(1024, 768), debug_exit=False) as guest:
        exercise(guest, disk, out, cases)
    print(f"{args.accel} M48a passed for {', '.join(cases)}")


if __name__ == "__main__":
    main()
