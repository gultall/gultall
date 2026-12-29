"""Exercise the ordinary system image and its resident diagnostic display."""
import argparse
import subprocess
import time
from pathlib import Path
from tempfile import TemporaryDirectory, mkdtemp

from build.common import BUILD, ROOT, SYSTEM_IMAGE
from tests.applications.check_framebuffer import read_ppm
from tests.kernel.check_keyboard_line import Guest


def title_matches(label, width, scale, pixels):
    # A firmware frame can still be drawing when QMP captures the screen.
    # Verify the requested page's actual title using the built-in glyphs.
    titles = {'overview': 'Overview', 'log': 'Kernel log', 'older': 'Kernel log',
              'storage': 'Storage', 'automatic': 'Overview', 'after-loss': 'Kernel log',
              'faults': 'Process faults'}
    if label not in titles:
        return True
    font_dir = ROOT / 'target/x86_64-unknown-none/release/build'
    font = next(font_dir.rglob('terminal-bold.bin')).read_bytes()
    for col, char in enumerate(titles[label], len(' GULTALL   /   ')):
        base = (ord(char) - 32) * 192
        for y in range(16):
            for x in range(12):
                offset = ((2+y)*width + col*12+x)*scale*3
                coverage = font[base+y*12+x]
                if pixels[offset] != (22*(255-coverage)+255*coverage)//255:
                    return False
    return True


def screen(guest, label, display, visible=True, lost=False, previous=None):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline:
        width, height, pixels = read_ppm(guest.capture(label, display))
        scale = max(1, min(3, width // 1000, height // 650))
        header = pixels[:3] == bytes((22, 68, 90))
        pos = width * 60 * scale * 3
        red = pixels[pos:pos+3] == bytes((145, 38, 38))
        if header == visible and red == lost and pixels != previous:
            # Wait for the complete page, including the last scan line on GOP.
            if not visible:
                return pixels
            if pixels[-3:] == bytes((16, 24, 32)) and title_matches(label, width, scale, pixels):
                time.sleep(.35)
                _, _, settled = read_ppm(guest.capture(label, display))
                if settled == pixels:
                    return pixels
        time.sleep(.15)
    raise AssertionError((label, guest.text()[-1500:]))


def run(image, accel, backend):
    directory = Path(mkdtemp(prefix='flight-', dir=BUILD))
    print(directory, flush=True)
    with TemporaryDirectory(dir=directory) as scratch:
        exercise(image, accel, backend, directory, Path(scratch))


def exercise(image, accel, backend, directory, scratch):
    disk = scratch / 'disk.img'
    subprocess.run(['cp', '--reflink=auto', '--sparse=always', image, disk], check=True)
    usb = backend == 'usb'
    gpu = backend == 'gpu'
    display = 1 if gpu else None
    options = []
    if gpu:
        spare = scratch / 'spare.img'
        with spare.open('wb') as file:
            file.truncate(8 << 20)
        options = ['-drive', f'if=none,id=spare,format=raw,file={spare}',
                   '-device', 'virtio-blk-pci,disable-legacy=on,drive=spare,addr=08.0']
    with Guest(2, backend, root=directory, system_image=disk, ram=1024,
               debug_exit=False, accel=accel, graphics=gpu, extra_options=options,
               text_profile=not gpu and backend != 'startup', keyboards=0,
               system_usb=usb, graphics_size=(1024, 768) if gpu else None) as guest:
        if backend == 'startup':
            guest.wait('Starting graphical desktop...', timeout=180)
            guest.qmp('block_resize', {'device': 'system', 'size': disk.stat().st_size + 1048576})
            screen(guest, 'startup-loss', display, lost=True)
            # Losing init's backing can also trigger its existing fatal policy.
            if 'FATAL' in guest.text():
                assert 'INIT_FATAL' in guest.text(), guest.text()[-1500:]
            print(backend, 'PASS')
            return
        guest.wait('init: desktop ready', timeout=180)
        if gpu:
            guest.qmp('block_resize', {'device': 'spare', 'size': 9 << 20})
            time.sleep(1)
            screen(guest, 'unrelated', display, visible=False)
        guest.key('ctrl', True)
        guest.key('alt', True)
        guest.tap('f11')
        guest.key('alt', False)
        guest.key('ctrl', False)
        overview = screen(guest, 'overview', display)
        guest.tap('f2')
        log = screen(guest, 'log', display, previous=overview)
        guest.tap('pgup')
        older = screen(guest, 'older', display, previous=log)
        guest.tap('f4')
        screen(guest, 'storage', display, previous=older)
        guest.tap('esc')
        screen(guest, 'desktop', display, visible=False)
        if usb:
            guest.qmp('device_del', {'id': 'system-usb'})
            # A direct port may only detect removal on the next I/O.
            guest.tap('meta_l')
        else:
            # A changed capacity irreversibly retires the virtio-blk disk.
            guest.qmp('block_resize', {'device': 'system', 'size': disk.stat().st_size + 1048576})
        lost = screen(guest, 'automatic', display, lost=True)
        guest.tap('f2')
        after = screen(guest, 'after-loss', display, lost=True, previous=lost)
        guest.tap('f5')
        screen(guest, 'faults', display, lost=True, previous=after)
        print(backend, 'PASS')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--image', type=Path, default=SYSTEM_IMAGE)
    parser.add_argument('--accel', default='kvm')
    parser.add_argument('--backend', choices=('gpu', 'firmware', 'usb', 'startup'), default='gpu')
    args = parser.parse_args()
    run(args.image, args.accel, args.backend)
