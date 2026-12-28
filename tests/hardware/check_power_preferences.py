#!/usr/bin/env python3
"""Exercise the Power applet and per-user persistence on an installed QEMU guest."""
import argparse
import json
from pathlib import Path

import expected_version
from tests.desktop.check_launcher_helper import launcher
from gultall import kernel_release
from tests.boot.check_startup import label_pixels
from tests.desktop.check_terminal import type_text
from tests.accounts.check_session_login import boot_image
from tests.accounts.check_session_power import expect_reset
from tests.desktop.check_launcher import artwork, opaque_points
from tests.desktop.check_locking import LOCKED, UNLOCKED, boot, lock_visible
from tests.desktop.check_desktop_shell import close_welcome
from tests.accounts.check_runas_administrator import command
from tests.applications.check_file_manager import read_file, wait_file
from tests.desktop.check_status import choose
from tests.desktop.check_control_panel import (OWNER, PEER, click, config, decoded, settings_menu,
                         sign_in, terminal_ready, window)


POWER = ((5, 5, '202936'), (18, 15, '596980'), (18, 96, '596980'))
BOOT = 'BOOT 1: kernel entry'


def open_power(screen):
    settings_menu(screen)
    window(screen, 'control-panel', ((5, 5, '202936'), (26, 33, '526173')))
    screen.key('home')
    for _ in range(6):
        screen.key('right')
    screen.key('ret')
    return window(screen, 'power-from-control-panel', POWER)


def qualify(system, enrolled, out, accel, label=expected_version.LABEL):
    out.mkdir(parents=True)
    disk = boot_image(system, enrolled, out, installed_mode=True)
    with boot(disk, out, 'desktop', accel) as guest:
        guest.wait(BOOT, timeout=60)
        label_pixels(guest.capture('version', display=0), label, 181)
        sign_in(guest, *OWNER, 1000, 1)
        screen = launcher(guest)
        close_welcome(guest, screen, 'owner-welcome')

        screen.menu()
        command(guest, 'terminal')
        terminal_ready(screen, 'version-terminal')
        base = f'/home/{OWNER[0]}'
        command(guest, 'cat /sys/summary > ~/m44b-summary && fetch > ~/m44b-fetch && '
                       'write ~/m44b-ready ready')
        data = wait_file(guest, disk, out, base + '/m44b-ready', b'ready')
        summary = read_file(data, base + '/m44b-summary')
        fetch = read_file(data, base + '/m44b-fetch')
        release = kernel_release(label)
        assert json.loads(summary)['kernel_release'] == release
        assert release.encode() in fetch
        (out / 'sys-summary.json').write_bytes(summary)
        (out / 'fetch.txt').write_bytes(fetch)
        screen.chord('alt', 'f4')

        power = open_power(screen)
        click(screen, power, 25, 22)
        click(screen, power, 25, 49)
        config(guest, disk, out, OWNER[0], 'power', lambda raw: decoded(raw) == {
            'show_battery_percentage': False, 'lock_on_lid_close': False})
        screen.chord('ctrl', 'alt', 'l')
        guest.wait(LOCKED)
        screen.see('manual-lock', lock_visible)
        type_text(guest, OWNER[1] + '\n')
        guest.wait(UNLOCKED)
        window(screen, 'power-after-unlock', POWER)
        screen.chord('alt', 'f4')
        screen.chord('alt', 'f4')

        icon = opaque_points(Path(__file__).resolve().parents[2] / 'assets/icons/power.png')
        screen.search('power', icon, 'power-search-icon')
        screen.key('down')
        screen.chord('ctrl', 'ret')
        screen.see('power-quick-launch-icon', lambda im: artwork(im, 115, screen.top + 10, icon))
        screen.key('esc')
        screen.click(127, screen.top + 20)
        window(screen, 'power-from-quick-launch', POWER)
        screen.chord('alt', 'f4')

        choose(screen, 1)
        sign_in(guest, *PEER, 1001, 2)
        screen = launcher(guest)
        close_welcome(guest, screen, 'peer-welcome')
        power = open_power(screen)
        click(screen, power, 25, 22)
        config(guest, disk, out, PEER[0], 'power', lambda raw: decoded(raw) == {
            'show_battery_percentage': False})

        choose(screen, 3)
        expect_reset(guest, BOOT, 2)
        sign_in(guest, *OWNER, 1000, 3)
        screen = launcher(guest)
        close_welcome(guest, screen, 'owner-after-reboot')
        power = open_power(screen)
        click(screen, power, 25, 22)
        click(screen, power, 25, 49)
        config(guest, disk, out, OWNER[0], 'power', lambda raw: decoded(raw) == {
            'show_battery_percentage': True, 'lock_on_lid_close': True})
    print(f'M44b Power applet, launcher, account isolation, reboot persistence and version PASS ({accel})')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('system', 'enrolled', 'out'):
        parser.add_argument(name, type=Path)
    parser.add_argument('--accel', default='kvm', choices=('kvm', 'tcg'))
    parser.add_argument('--label', default=expected_version.LABEL)
    args = parser.parse_args()
    qualify(args.system.resolve(), args.enrolled.resolve(), args.out.resolve(), args.accel,
            args.label)
