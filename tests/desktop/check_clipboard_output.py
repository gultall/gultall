#!/usr/bin/env python3
"""Check Unicode output and release reports in the installed graphical Terminal."""
import argparse
import json
from pathlib import Path
import subprocess

import expected_version
from tests.desktop.check_launcher_helper import launcher
from tests.boot.check_startup import label_pixels
from tests.desktop.check_terminal import signature
from tests.desktop.check_terminal_ansi import BLACK, GRAY, RED, mask, styled
from tests.boot.check_installer import FIXTURE_ACCOUNTS, layout
from tests.accounts.check_session_login import boot_image
from tests.accounts.check_acl import sign_in
from tests.desktop.check_launcher import replace_partition
from tests.desktop.check_locking import boot
from tests.desktop.check_desktop_shell import close_welcome
from tests.accounts.check_runas_administrator import command
from tests.applications.check_file_manager import launch_terminal, read_file, wait_file
from tests.desktop.check_file_dialogs import active_application


def seed(disk, output):
    data = output / 'enrolled.img'
    first = output / 'unicode-first'
    second = output / 'unicode-second'
    first.write_bytes(b'\x1b[H\x1b[2J\x1b[91m\xce')
    second.write_bytes(b'\xa9\x1b[0m\xe2\x82A\xef\xbf\xbd\r\n')
    for part in (first, second):
        result = subprocess.run(
            ['debugfs', '-w', '-R', f'write "{part}" /{part.name}', data],
            check=True, capture_output=True, text=True,
        )
        assert 'Allocated inode:' in result.stdout, result
    replace_partition(disk, layout(disk).parts[2], data)


def run(system, enrolled, output, accel, paste_probe=False):
    output.mkdir(parents=True)
    disk = boot_image(system, enrolled, output, installed_mode=True)
    seed(disk, output)
    with boot(disk, output, 'desktop', accel) as guest:
        guest.wait('BOOT 1: kernel entry', timeout=60)
        label_pixels(guest.capture('version', display=0), expected_version.LABEL, 181)
        sign_in(guest, *FIXTURE_ACCOUNTS[1], 1001, 1)
        screen = launcher(guest)
        close_welcome(guest, screen, 'welcome')
        launch_terminal(screen)
        x, y = active_application(screen, (512, 288), 'terminal-active')
        origin = (x, y + 24)  # Terminal's menu bar precedes the grid.
        # Both files are written by one cat job. The multibyte scalar thus
        # crosses ordinary output writes without a foreground reset between them.
        command(guest, 'cat /data/unicode-first /data/unicode-second')

        def expected_row(image):
            if not (styled(image, origin, 0, 0, BLACK, RED)
                    and styled(image, origin, 1, 0, BLACK, GRAY)
                    and styled(image, origin, 2, 0, BLACK, GRAY)):
                return False
            omega, malformed, ascii_witness, replacement = [
                signature(image, origin, col, 0) for col in range(4)
            ]
            return (malformed == replacement
                    and ascii_witness != replacement
                    and mask(omega, BLACK) != mask(replacement, BLACK))

        screen.see('utf8-output', expected_row)
        command(guest, 'fetch > ~/m39c-fetch && cat /sys/summary > ~/m39c-summary && '
                'write ~/m39c-ready yes')
        witness = wait_file(guest, disk, output, '/home/alice/m39c-ready', b'yes')
        fetch = read_file(witness, '/home/alice/m39c-fetch')
        summary = read_file(witness, '/home/alice/m39c-summary')
        assert expected_version.RELEASE.encode() in fetch and json.loads(summary)['kernel_release'] == expected_version.RELEASE
        (output / 'fetch.txt').write_bytes(fetch)
        (output / 'sys-summary.json').write_bytes(summary)
        if paste_probe:
            command(guest, '/tests/terminal_probe paste-host > ~/m39c-paste-probe')
            witness = wait_file(guest, disk, output, '/home/alice/m39c-paste-probe',
                                b'HOSTED PASTE CHECKS PASS\n')
            (output / 'paste-probe.txt').write_bytes(read_file(witness, '/home/alice/m39c-paste-probe'))
    print(f'M39c installed Terminal output and version passed ({accel})')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('system', type=Path)
    parser.add_argument('enrolled', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--accel', choices=('kvm', 'tcg'), default='kvm')
    parser.add_argument('--paste-probe', action='store_true',
                        help='exercise the native host ABI on a GULTALL_TERMINAL_TESTS image')
    args = parser.parse_args()
    run(args.system, args.enrolled, args.output.resolve(), args.accel, args.paste_probe)
