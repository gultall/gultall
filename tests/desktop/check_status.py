#!/usr/bin/env python3
"""Exercise the installed M40b clock and Menu session actions."""

import argparse
from pathlib import Path

import expected_version
from tests.desktop.check_launcher_helper import MENU_SPACING, ROW, launcher
from tests.boot.check_startup import label_pixels
from tests.kernel.check_graphics import pixel
from tests.desktop.check_fonts import region
from tests.desktop.check_terminal import type_text
from tests.accounts.check_session_login import boot_image
from tests.accounts.check_session_power import expect_off, expect_reset
from tests.accounts.check_acl import GREETER, sign_in
from tests.desktop.check_launcher import ICONS
from tests.desktop.check_locking import LOCKED, UNLOCKED, boot, lock_visible, see_actions
from tests.desktop.check_desktop_shell import ALICE, OWNER, close_welcome
from tests.accounts.check_runas_administrator import command
from tests.applications.check_file_manager import editor_origin, launch_terminal, read_file, wait_file


def choose(screen, index, *, keyboard=False):
    screen.menu()
    x = 80
    y = screen.main + 3 * MENU_SPACING + (4 + index) * ROW + ROW // 2
    if keyboard:
        screen.move(x, y)
        screen.key('ret')
    else:
        screen.click(x, y)


def session(disk, output, accel):
    with boot(disk, output, 'session', accel) as guest:
        guest.wait('BOOT 1: kernel entry', timeout=60)
        label_pixels(guest.capture('version', display=0), expected_version.LABEL, 181)
        sign_in(guest, *ALICE, 1001, 1)
        screen = launcher(guest)
        close_welcome(guest, screen, 'alice-welcome')
        status_x = screen.width - 110
        screen.see('clock', lambda im: (
            pixel(im, status_x, screen.top + 9) == bytes.fromhex('65768e')
            and sum(min(pixel(im, x, y)) > 150
                    for x in range(status_x + 12, screen.width - 4)
                    for y in range(screen.top + 12, screen.top + 30)) > 50))

        launch_terminal(screen)
        command(guest, 'fetch > ~/m40b-fetch && cat /sys/summary > ~/m40b-summary && '
                'now > ~/m40b-now && write ~/m40b-ready ready')
        snapshot = wait_file(guest, disk, output, '/home/alice/m40b-ready', b'ready')
        for name in ('fetch', 'summary'):
            assert expected_version.RELEASE.encode() in read_file(snapshot, f'/home/alice/m40b-{name}')
        assert b'(America/Denver UTC-' in read_file(snapshot, '/home/alice/m40b-now')

        screen.search('editor', ICONS['editor'])
        screen.key('ret')
        initial = screen.see('editor-open', lambda im: editor_origin(im) is not None)
        x, y = editor_origin(initial)
        type_text(guest, 'Unsaved contents across Menu Lock')
        screen.move(790, 530)

        def document(im):
            return region(im, x + 5, y + 25, 325, 20)

        before = screen.see('edited-document', lambda im: document(im) != document(initial))

        def same_editor(im):
            return editor_origin(im) == (x, y) and document(im) == document(before)

        for count in (1, 2):
            choose(screen, 0, keyboard=count == 2)
            guest.wait(LOCKED, count=count)
            screen.see(f'locked-{count}', lock_visible)
            type_text(guest, ALICE[1] + '\n')
            guest.wait(UNLOCKED, count=count)
            screen.see(f'unlocked-{count}', same_editor)

        screen.chord('ctrl', 'alt', 'delete')
        see_actions(screen, 'security-dialog')
        screen.key('esc')
        screen.see('security-cancelled', same_editor)

        choose(screen, 1)
        guest.wait(GREETER, count=2)
        sign_in(guest, *OWNER, 1000, 2)
        screen = launcher(guest)
        close_welcome(guest, screen, 'owner-welcome')
        screen.see('other-account', lambda im: editor_origin(im) is None
                   and im[2].count(bytes(3)) < 18000)
        launch_terminal(screen)
        command(guest, 'write ~/m40b-owner-ready ready')
        wait_file(guest, disk, output, f'/home/{OWNER[0]}/m40b-owner-ready', b'ready')
    print(f'{accel}: splash, release, clock, pointer and keyboard Lock, retained Editor, '
          'Security cancellation and logout to another account passed', flush=True)


def power(disk, output, accel):
    for name, item in (('restart', 3), ('shutdown', 2)):
        with boot(disk, output, name, accel) as guest:
            sign_in(guest, *OWNER, 1000, 1)
            screen = launcher(guest)
            close_welcome(guest, screen, f'{name}-welcome')
            choose(screen, item)
            if name == 'restart':
                expect_reset(guest, GREETER, 2)
            else:
                expect_off(guest)
    print(f'{accel}: Menu Restart and Shutdown passed in separate runs', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('system', type=Path)
    parser.add_argument('enrolled', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--accel', choices=['kvm', 'tcg'], default='kvm')
    args = parser.parse_args()
    args.output.mkdir(parents=True)
    disk = boot_image(args.system, args.enrolled, args.output, installed_mode=True)
    session(disk, args.output, args.accel)
    power(disk, args.output, args.accel)


if __name__ == '__main__':
    main()
