#!/usr/bin/env python3
"""Check the ordinary shell's cat command against the kernel log stream."""
import argparse
from pathlib import Path
import re

import expected_version
import gultall
from tests.kernel.check_keyboard_line import Guest
from tests.boot.check_startup import label_pixels
from tests.shell.check_shell import type_text
from tests.shell.check_utilities import recovery_copy


def run(image, output, accel):
    output.mkdir(parents=True, exist_ok=True)
    disk = recovery_copy(image, output)
    guest = Guest(4, 'klog', root=output, system_image=disk, text_profile=True, ram=1024,
                  debug_exit=False, accel=accel)
    try:
        guest.wait('BOOT 1: kernel entry')
        label_pixels(guest.capture('version'), expected_version.LABEL, 181)
        guest.wait('gultall:/ $ ')
        assert f'OS VERSION: {expected_version.LABEL}' in guest.text()

        def command(line):
            before = guest.text()
            type_text(guest, line + '\n')
            guest.wait('gultall:/ $ ', count=before.count('gultall:/ $ ') + 1)
            return guest.text()[len(before):].replace('\x18\x1b[0m\x1b[?25h', '')

        reference = command('dmesg')
        assert '\n0\n' in command('echo $?')
        records = r'^\[ *\d+\.\d{6}\] .+$'
        expected = re.findall(records, reference, re.MULTILINE)
        assert len(expected) > 1 and any('Boot clock initialized' in row for row in expected)
        output = command('cat /dev/klog /etc/version.jsonc')
        assert re.findall(records, output, re.MULTILINE) == expected, output
        assert expected_version.RAW.decode().strip() in output and 'cat: ' not in output, output
        assert '\n0\n' in command('echo $?')
        assert 'error -2' in command('cat /cat-missing')
        assert '\n1\n' in command('echo $?')
        print(f'{accel}: {expected_version.LABEL} splash, {len(expected)} ordered kernel records, '
              'cat EOF/status, regular file, and missing file PASS', flush=True)
    finally:
        guest.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--image', type=Path, default=gultall.SYSTEM_IMAGE)
    parser.add_argument('--output', type=Path, default=gultall.BUILD / 'm27-klog')
    parser.add_argument('--accel', choices=('kvm', 'tcg'), default='kvm')
    args = parser.parse_args()
    run(args.image, args.output, args.accel)
