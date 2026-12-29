#!/usr/bin/env python3
"""Interrupt App Studio after a snapshot and during publication in a real guest."""
import argparse
from pathlib import Path
import shutil
import subprocess
import time

import disk_layout
from gultall import acl_value
from tests.accounts.check_runas_administrator import command, wait_file
from tests.accounts.check_session_accounts import read
from tests.applications.check_file_manager import launch_terminal
from tests.desktop.check_desktop_shell import close_welcome
from tests.desktop.check_file_dialogs import active_application
from tests.desktop.check_launcher import replace_partition
from tests.desktop.check_launcher_helper import launcher
from tests.kernel.check_keyboard_line import Guest


def stage(disk, out):
    with disk.open('rb') as stream:
        part = disk_layout.read_layout(stream).parts[1]
    volume = disk_layout.extract_partition(disk, part, out / 'system.ext4')
    fixture = Path(__file__).resolve().parent / 'fixtures/recovery-guest.mjs'
    acl = out / 'fixture.acl'
    acl.write_bytes(acl_value(False, 0o644))
    dest = '/usr/share/gultall/studio.js'
    script = (f'rm {dest}\nwrite "{fixture}" {dest}\n'
              f'ea_set -f "{acl}" {dest} trusted.gultall.acl\n')
    subprocess.run(['debugfs', '-w', '-f', '-', volume], input=script, text=True,
                   capture_output=True, check=True)
    assert read(volume, dest) == fixture.read_bytes()
    replace_partition(disk, part, volume)
    volume.unlink()


def verify(guest, disk, out):
    guest.wait("init: automatic login admitted account=1000", timeout=120)
    screen = launcher(guest)
    close_welcome(guest, screen, 'welcome')
    launch_terminal(screen)
    active_application(screen, (512, 312), 'terminal')
    time.sleep(1)
    phases = [('app-studio start', b'43'), ('app-studio cut', b'44'),
              ('rad build Resume', b'1'), ('app-studio repair', b'0'),
              ('app-studio check', b'0')]
    for i, (line, code) in enumerate(phases):
        command(guest, f'{line} > log{i} 2> err{i}')
        time.sleep(1.5)
        command(guest, f'echo $? > code{i}')
        data = wait_file(guest, disk, out, f'/home/user/code{i}', code)
        if i == 2:
            assert b'incomplete save' in read(data, '/home/user/err2')
    assert b'Recovery PASS' in read(data, '/home/user/log4')
    assert 'USER_FAULT' not in guest.text()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--accel', choices=('kvm', 'tcg'), default='kvm')
    args = parser.parse_args()
    out = args.output.resolve()
    out.mkdir(parents=True, exist_ok=True)
    disk = out / 'live.img'
    shutil.copyfile(args.image, disk)
    stage(disk, out)
    with Guest(4, 'recovery', root=out, system_image=disk, graphics=True,
               ram=4096, accel=args.accel, graphics_size=(800, 600), debug_exit=False) as guest:
        verify(guest, disk, out)
    print(f'{args.accel} App Studio recovery passed.')


if __name__ == '__main__':
    main()
