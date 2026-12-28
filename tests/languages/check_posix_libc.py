#!/usr/bin/env python3
"""Exercise the M41b hosted POSIX probe in an installed Terminal."""
import argparse
from tests.languages.probes import require_probe
from contextlib import ExitStack
import json
from pathlib import Path

import expected_version
from PIL import Image

from gultall import ROOT
from tests.boot.check_startup import label_pixels
from tests.storage.check_host_sharing import backend
from tests.accounts.check_session_login import boot_image
from tests.desktop.check_locking import boot
from tests.desktop.check_desktop_shell import ALICE
from tests.desktop.check_associations import Desktop, observed_file


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('system', type=Path)
    parser.add_argument('enrolled', type=Path)
    parser.add_argument('output', type=Path)
    parser.add_argument('--build-date', required=True)
    parser.add_argument('--accel', choices=('kvm', 'tcg'), default='kvm')
    parser.add_argument('--regressions', action='store_true')
    parser.add_argument('--virtiofsd', help='also verify timestamp writes to a real virtio-fs export')
    args = parser.parse_args()
    require_probe(args.system, "mlibc_posix_probe")
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True)
    disk = boot_image(args.system, args.enrolled, output, installed_mode=True)
    with ExitStack() as stack:
        socket = None
        if args.virtiofsd:
            share = output / 'export'
            share.mkdir()
            remote = share / 'timestamps'
            remote.write_text('M41b timestamp witness\n')
            _, socket = stack.enter_context(backend(args.virtiofsd, share, output / 'virtiofsd.log'))
        guest = stack.enter_context(boot(disk, output, 'installed', args.accel, host_share_socket=socket))
        guest.wait('SPLASH input window open', timeout=60)
        splash = guest.capture('version', display=0)
        label_pixels(splash, expected_version.LABEL, 181, build_date=args.build_date)
        with Image.open(splash) as image:
            image.save(output / 'splash-version.png')
        desktop = Desktop(guest, disk, output)
        desktop.login(ALICE, 1001, 1)

        def record(name, predicate):
            raw = observed_file(desktop, f'/home/alice/m41b-{name}', predicate)
            (output / name).write_bytes(raw)
            return raw

        desktop.shell('fetch >~/m41b-fetch && cat /sys/summary >~/m41b-summary')
        record('fetch', lambda raw: raw and expected_version.LABEL.encode() in raw and expected_version.RELEASE.encode() in raw)
        summary = record('summary', lambda raw: raw and expected_version.RELEASE.encode() in raw)
        assert json.loads(summary)['kernel_release'] == expected_version.RELEASE
        desktop.shell('ln -s target ~/m41b-link', focus=False)
        desktop.shell('cd ~ && /tests/mlibc_posix_probe ~/m41b-link >~/m41b-probe 2>~/m41b-errors '
                      '&& echo yes >~/m41b-status || echo no >~/m41b-status', focus=False)
        status = record('status', lambda data: data and data.endswith(b'\n'))
        errors = record('errors', lambda data: data is not None)
        assert status == b'yes\n', errors
        raw = record('probe', lambda data: data is not None)
        assert raw == b'M41B POSIX PRIMITIVES PASS\n', raw
        desktop.shell('/tests/mlibc_posix_probe redirect-stat /etc/version.jsonc '
                      '</etc/version.jsonc >~/m41b-redirect 2>~/m41b-redirect-errors '
                      '&& echo yes >~/m41b-redirect-status || echo no >~/m41b-redirect-status', focus=False)
        status = record('redirect-status', lambda data: data and data.endswith(b'\n'))
        errors = record('redirect-errors', lambda data: data is not None)
        assert status == b'yes\n', errors
        raw = record('redirect', lambda data: data is not None)
        assert raw == b'M41B REDIRECT STAT PASS\n', raw
        desktop.shell('/tests/mlibc_posix_probe redirect-times /home/alice/m41b-redir-times '
                      '>~/m41b-redir-times 2>~/m41b-redir-times-errors '
                      '&& echo yes >~/m41b-redir-times-status || echo no >~/m41b-redir-times-status', focus=False)
        status = record('redir-times-status', lambda data: data and data.endswith(b'\n'))
        errors = record('redir-times-errors', lambda data: data is not None)
        assert status == b'yes\n', errors
        if args.virtiofsd:
            desktop.shell('/tests/mlibc_posix_probe remote-time /mnt/host/timestamps '
                          '>~/m41b-remote 2>~/m41b-remote-errors '
                          '&& echo yes >~/m41b-remote-status || echo no >~/m41b-remote-status', focus=False)
            status = record('remote-status', lambda data: data and data.endswith(b'\n'))
            errors = record('remote-errors', lambda data: data is not None)
            assert status == b'yes\n', errors
            record('remote', lambda data: data == b'M41B VIRTIO-FS TIMES PASS\n')
            observed = remote.stat()
            assert observed.st_atime_ns == 1200000000000100001, observed
            assert observed.st_mtime_ns == 1300000000000200002, observed
        if args.regressions:
            desktop.shell("M41A_WITNESS='two words' /tests/mlibc_probe -f ~/m41b-old-file "
                          '>~/m41b-old-probe 2>~/m41b-old-errors', focus=False)
            record('old-probe', lambda data: data == b'M41A HOSTED LIBC PASS\n')
            record('old-errors', lambda data: data == b'M41A HOSTED STDERR PASS\n')
            desktop.shell('/tests/tls_probe >~/m41b-tls', focus=False)
            record('tls', lambda data: data == b'M41A NATIVE TLS PASS\n')
            desktop.shell('/tests/mlibc_copy </usr/share/licenses/mlibc/compiler-rt.LICENSE | '
                          '/tests/mlibc_copy >~/m41b-copied', focus=False)
            expected = (ROOT / 'vendor/mlibc/sysdeps/gultall/compiler-rt/LICENSE.TXT').read_bytes()
            record('copied', lambda data: data == expected)
            desktop.shell('man --plain /tests/mlibc_posix_probe >~/m41b-man', focus=False)
            record('man', lambda data: data and b'native futex' in data)
    print(f'{args.accel}: installed hosted POSIX probe and version checks passed')


if __name__ == '__main__':
    main()
