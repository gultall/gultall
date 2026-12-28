#!/usr/bin/env python3
"""Exercise Rust init on a production split image with and without its data disk."""
import argparse
from pathlib import Path
import shutil

import expected_version
import gultall
from tests.kernel.check_keyboard_line import Guest
from tests.boot.check_startup import label_pixels
from tests.shell.check_shell import type_text as console_keys
from tests.desktop.check_windows import Desktop
from tests.desktop.check_terminal import A, PROMPT, read_rows, type_text
from tests.desktop.check_terminal_ansi import GRAY, bar
from tests.kernel.check_block import normal_letters
from tests.boot.check_disk_boot import terminal
from tests.desktop.check_shutdown import arm_flush_error, disk_stats, once_flush_error
from tests.storage.check_symlinks import command
from tests.boot.check_data_recovery import FLUSHED, ROOT_READY, console_ready
from tests.storage.check_remount import shutdown

VERSION = expected_version.LABEL
DESKTOP_READY = 'init: desktop ready'
SHELL_START = 'init service=shell file=/etc/init/services/shell.jsonc: starting'


def desktop_case(output, system, data, accel):
    failure = output / 'data-flush.conf'
    once_flush_error(failure)
    with Guest(4, 'desktop', root=output, system_image=system, data_image=data,
               graphics=True, ram=1024, accel=accel, debug_exit=False,
               data_blkdebug=failure, extra_options=('-no-shutdown',)) as guest:
        guest.wait('BOOT 1: kernel entry', timeout=65)
        label_pixels(guest.capture('version', display=0), VERSION, 181)
        guest.wait(ROOT_READY)
        guest.wait(DESKTOP_READY)
        first = Desktop(guest)
        terminal(first)
        first.chord('ctrl', 'alt', 'esc')
        guest.wait('compositor: exit requested by keyboard')
        guest.wait('init service=desktop file=/etc/init/services/desktop.jsonc: exited kind=1 status=0')
        guest.wait(DESKTOP_READY, count=2)
        desktop = Desktop(guest)
        terminal(desktop)
        desktop.move(700, 440)
        letters = normal_letters(guest, desktop, punctuation='.:[]-/~$_')

        def shell(label, line, expected=None):
            type_text(guest, 'clear\n')
            desktop.see(f'{label}-ready', lambda im: bar(im, A, len(PROMPT), 1, GRAY))
            type_text(guest, line + '\n')
            desktop.see(label, lambda im: any(
                bar(im, A, len(PROMPT), row, GRAY) for row in range(2, 11)
            ) and (expected is None or
                   any(expected in row for row in read_rows(im, letters, A, 48, 11))))

        shell('home', 'printenv HOME', '/home/root')
        shell('path', 'printenv PATH', '/bin:/usr/local/bin')
        shell('version-file', 'cat /etc/version.jsonc', VERSION)
        shell('prepare', 'write ~/m28d-note before')
        shell('read-before', 'cat ~/m28d-note', 'before')
        arm_flush_error(guest, data, 'data')
        shell('shutdown-failed', 'shutdown', 'failed: error -5')
        guest.wait('power: native data checkpoint or flush failed: Io')
        assert disk_stats(guest, 'data')['failed_flush_operations'] == 1
        assert guest.qmp('query-status')['running']
        assert FLUSHED not in guest.text()
        shell('resume', 'write ~/m28d-note resumed')
        shell('read-resumed', 'cat ~/m28d-note', 'resumed')
        shutdown(guest, graphical=True)
    print(f'{accel}: Rust init desktop replacement, input, launch, flush error and shutdown retry PASS',
          flush=True)


def recovery_case(output, system, accel):
    with Guest(1, 'recovery', root=output, system_image=system,
               graphics=True, ram=1024, accel=accel, debug_exit=False,
               extra_options=('-no-shutdown',)) as guest:
        console_ready(guest, version=VERSION)
        assert 'device: selected function absent' in guest.text()
        assert 'init: starting console recovery shell' in guest.text()
        assert 'desktop.jsonc: configured' not in guest.text()
        command(guest, 'printenv PATH', '/bin')
        command(guest, 'echo home-$HOME', 'home-')
        console_keys(guest, 'exit\n')
        guest.wait('init service=shell file=/etc/init/services/shell.jsonc: exited kind=1 status=0')
        guest.wait(SHELL_START, count=2)
        guest.wait(PROMPT, count=4)
        command(guest, 'echo recovery-respawned', 'recovery-respawned')
        shutdown(guest)
    print(f'{accel}: missing data, ordinary recovery shell, console respawn and shutdown PASS',
          flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--split', type=Path, required=True)
    parser.add_argument('--data', type=Path, required=True)
    parser.add_argument('--output', type=Path, default=gultall.BUILD / 'm28d')
    parser.add_argument('--accel', choices=('kvm', 'tcg'), default='kvm')
    args = parser.parse_args()
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    system, data = (output / name for name in ('split.img', 'data.img'))
    shutil.copyfile(args.split, system)
    shutil.copyfile(args.data, data)
    desktop_case(output, system, data, args.accel)
    recovery_case(output, system, args.accel)


if __name__ == '__main__':
    main()
