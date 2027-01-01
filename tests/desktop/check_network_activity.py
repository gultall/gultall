#!/usr/bin/env python3
"""Check production tray activity and numeric ping with and without a NIC."""
import argparse
import json
from pathlib import Path
import time

from tests.accounts.check_acl import sign_in
from tests.accounts.check_runas_administrator import command, wait_file
from tests.accounts.check_session_accounts import read
from tests.accounts.check_session_login import boot_image
from tests.applications.check_file_manager import logout
from tests.desktop.check_status_tray import right_click, MENU_RIM
from tests.desktop.check_terminal_ansi import GRAY, bar
from tests.kernel.check_graphics import pixel
from tests.kernel.check_keyboard_line import Guest
from tests.shell.check_predicates import desktop, opened


def tray_status(screen, image, network):
    glyph = bytes.fromhex('65e499' if network else 'ff8278')
    return any(pixel(image, screen.width - 123 + i, screen.top + 22 + j) == glyph
               for i in range(-3, 4) for j in range(-5, 2))


def details(image):
    return image[2].count(bytes.fromhex('151e2b')) > 80000


def activity(screen, network):
    x, y = screen.width - 123, screen.top + 22

    def icon(image):
        return tray_status(screen, image, network)

    def menu(image):
        return pixel(image, screen.width - 180, screen.top - 32) == MENU_RIM

    screen.see('network-attached' if network else 'no-network', icon)
    screen.click(x, y)
    screen.see('activity-window', details)
    screen.key('esc')
    screen.move(50, 40)
    screen.see('activity-closed', lambda frame: icon(frame) and not details(frame))
    right_click(screen, (x, y))
    screen.see('activity-menu', menu)
    # More than a heartbeat and two sampler periods must leave this menu alone.
    time.sleep(2.5)
    screen.see('activity-menu-retained', menu)
    screen.click(screen.width - 100, screen.top - 17)
    screen.see('activity-reopened', details)
    screen.chord('alt', 'f4')
    screen.see('activity-reclosed', lambda frame: not details(frame))


def verify(image, output, accel, mode):
    output.mkdir(parents=True)
    disk = boot_image(image, image, output, installed_mode=True)
    network = mode == 'user'
    with Guest(4, 'activity', root=output, graphics=True, graphics_size=(800, 600),
               system_image=disk, ram=1024, debug_exit=False, accel=accel,
               extra_options=('-no-shutdown',), network=mode) as guest:
        guest.wait("BOOT 1: kernel entry", timeout=90)
        sign_in(guest, 'user', 'password', 1000, 1)
        screen = desktop(guest)
        activity(screen, network)
        x, y = opened(screen)
        origin = (x, y + 24)  # Terminal tab strip below its menu.
        screen.see('shell-ready', lambda frame: any(
            bar(frame, origin, len('user@gultall:/data/home/user $ '), row, GRAY)
            for row in range(11)))
        command(guest, 'cd ~ && cat /sys/network > before')
        command(guest, 'ping -6 -c 1 fe80::1 2> usage || echo $? > ambiguous')
        wait_file(guest, disk, output, '/home/user/ambiguous', b'2')
        # Submit the status capture with ping. A foreground job can suspend
        # shell input long enough to overrun an emulated keyboard queue.
        command(guest, 'ping -4 -c 3 10.0.2.2 > replies 2> err && echo 0 > status || echo $? > status')
        if network:
            time.sleep(.3)  # Let the foreground job take its terminal lease.
            screen.click(screen.width - 123, screen.top + 22)
            screen.see('activity-traffic', details)
        wait_file(guest, disk, output, '/home/user/status', b'0' if network else b'2', timeout=45)
        if network:
            guest.capture('activity-totals', display=1)
            screen.key('esc')
            screen.move(50, 40)
            screen.see('activity-dismissed', lambda frame: not details(frame))
        command(guest, 'cat /sys/network > after && write finished yes')
        snapshot = wait_file(guest, disk, output, '/home/user/finished', b'yes', timeout=45)

        def saved(name):
            data = read(snapshot, '/home/user/' + name)
            (output / name).write_bytes(data)
            return data

        assert saved('ambiguous') == b'2\n' and b'Usage: ping' in saved('usage')
        before, after = [json.loads(saved(name)) for name in ('before', 'after')]
        assert before['version'] == after['version'] == 2
        status, replies, error = saved('status'), saved('replies'), saved('err')
        if network:
            old, = before['interfaces']
            nic, = after['interfaces']
            assert old['id'] == nic['id']
            assert nic['ipv4']['gateway'] == '10.0.2.2'
            assert nic['ipv4']['address'].startswith('10.0.2.')
            assert status == b'0\n' and not error, (status, replies, error)
            assert b'3 sent, 3 received, 0% loss' in replies
            for sequence in range(1, 4):
                assert f'10.0.2.2 seq={sequence} ttl='.encode() in replies
            for field in ('rx_bytes', 'tx_bytes'):
                assert nic[field] > old[field]
            guest.qmp('set_link', {'name': 'n0', 'up': False})
            screen.see('carrier-lost', lambda image: tray_status(screen, image, False))
            command(guest, 'cat /sys/network > down && write observed yes')
            snapshot = wait_file(guest, disk, output, '/home/user/observed', b'yes')
            down, = json.loads(saved('down'))['interfaces']
            assert down['id'] == nic['id'] and down['carrier'] is False
            assert not down['ipv4'].get('address') and not down['ipv6']['addresses']
        else:
            assert before['interfaces'] == after['interfaces'] == []
            assert status == b'2\n' and b'no network interface' in error, (status, replies, error)
        # Both cases now have no carrier. A fresh login should create a
        # single client with no window carried over from the preceding login.
        screen.click(screen.width - 123, screen.top + 22)
        screen.see('activity-before-logout', details)
        logout(screen)
        sign_in(guest, 'user', 'password', 1000, 2)
        screen = desktop(guest)
        screen.see('new-login', lambda im: tray_status(screen, im, False) and not details(im))
        assert guest.text().count('network-status.jsonc: launched') == 2
        print(f'{accel} {mode} tray, menu, window, report, ping and logout passed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--accel', choices=('kvm', 'tcg'), default='tcg')
    parser.add_argument('--mode', choices=('none', 'user', 'both'), default='both')
    args = parser.parse_args()
    for mode in ('none', 'user') if args.mode == 'both' else (args.mode,):
        verify(args.image, args.output.resolve() / mode, args.accel, mode)
