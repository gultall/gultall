#!/usr/bin/env python3
"""Exercise Studio restricted saves, trust, isolated rendering, timeout, retry and stale replies."""
import argparse
from pathlib import Path
import shutil
import subprocess
import time

import disk_layout
from gultall import acl_value
from tests.accounts.check_runas_administrator import command, wait_file
from tests.accounts.check_session_accounts import read
from tests.applications.check_file_manager import dialog_active, launch_terminal
from tests.desktop.check_desktop_shell import close_welcome
from tests.desktop.check_file_dialogs import active_application
from tests.desktop.check_launcher import replace_partition
from tests.desktop.check_launcher_helper import launcher
from tests.kernel.check_keyboard_line import Guest


def stage(disk, out):
    with disk.open('rb') as stream:
        part = disk_layout.read_layout(stream).parts[1]
    volume = disk_layout.extract_partition(disk, part, out / 'system.ext4')
    fixture = out / 'trust.js'
    driver = Path(__file__).resolve().parent / 'fixtures/trust-guest.mjs'
    before, after = driver.read_bytes().split(b'// INSERT STUDIO')
    fixture.write_bytes(before + read(volume, '/usr/share/gultall/studio.js') + after)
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
    command(guest, 'cd ~ && app-studio Probe > trust.log 2> trust.err && write done yes')
    screen.see('trust', lambda im: dialog_active(im, (144, 196), (512, 184)))
    screen.click(396, 348)
    data = wait_file(guest, disk, out, '/home/user/restricted', b'yes', timeout=45)
    screen.see('request', lambda im: dialog_active(im, (144, 196), (512, 184)))
    screen.click(224, 348)
    data = wait_file(guest, disk, out, '/home/user/done', b'yes', timeout=60)
    assert b'Trust PASS' in read(data, '/home/user/trust.log')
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
    with Guest(4, 'trust', root=out, system_image=disk, graphics=True,
               ram=4096, accel=args.accel, graphics_size=(800, 600), debug_exit=False) as guest:
        verify(guest, disk, out)
    print(f'{args.accel} App Studio trust passed.')


if __name__ == '__main__':
    main()
