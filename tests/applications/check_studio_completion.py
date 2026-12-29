#!/usr/bin/env python3
"""Time Studio key dispatch through popup paint on a disposable image."""
import argparse
import json
import math
from pathlib import Path
import shutil
import subprocess
import time

import disk_layout
from gultall import acl_value
from tests.accounts.check_runas_administrator import command, wait_file
from tests.accounts.check_session_accounts import debugfs, read
from tests.applications.check_file_manager import launch_terminal
from tests.desktop.check_desktop_shell import close_welcome
from tests.desktop.check_file_dialogs import active_application, terminal_focus
from tests.desktop.check_launcher import replace_partition
from tests.desktop.check_launcher_helper import launcher
from tests.kernel.check_keyboard_line import Guest


def stage(disk, out):
    with disk.open('rb') as stream:
        part = disk_layout.read_layout(stream).parts[1]
    volume = disk_layout.extract_partition(disk, part, out / 'system.ext4')
    dest = '/usr/share/gultall/studio.js'
    driver = Path(__file__).resolve().parent / 'fixtures/completion-guest.mjs'
    fixture = out / 'timed.js'
    code = read(volume, dest)
    call = b'load(scriptArgs[1], false)'
    assert code.count(call) == 1
    code = code.replace(call, b'load(Rad.home+"/"+scriptArgs[1], true)')
    fixture.write_bytes(code + b'\n' + driver.read_bytes())
    acl = out / 'fixture.acl'
    acl.write_bytes(acl_value(False, 0o644))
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
    close_welcome(guest, screen, "welcome")
    launch_terminal(screen)
    terminal = active_application(screen, (512, 312), "terminal")
    time.sleep(1)
    for name in ("Hello", "Large"):
        command(guest, f'cd ~ && app-studio {name} > {name}.log 2> {name}.err && write {name}.done yes')
        # Each disk witness pauses all guest vCPUs. Keep polling out of
        # the measured interval by waiting for the IDE to close first.
        with disk.open('rb') as stream:
            part = disk_layout.read_layout(stream).parts[-1]
        deadline = time.monotonic() + 420
        while time.monotonic() < deadline:
            time.sleep(2)
            probe = disk_layout.extract_partition(disk, part, out / "probe.img")
            result, _ = debugfs(probe, f'cat /home/user/{name}.done')
            if result.strip() == b'yes':
                break
        terminal_focus(screen, terminal)
        data = wait_file(guest, disk, out, f'/home/user/{name}.done', b'yes', timeout=15)
        results = json.loads(read(data, f'/home/user/{name}.log'))
        (out / f'{name}.json').write_text(json.dumps(results, indent=2))
        print(name, results['forms'], 'forms', results['files'], 'files')
        metrics = results['metrics']
        print('enter to first list', metrics['enterToList'], 'ms')
        for kind, n in [('busy', 5), ('cold', 1), ('warm', 50), ('filter', 50), ('repeat', 50)]:
            samples = sorted(metrics[kind])
            assert len(samples) == n
            percentiles = [round(samples[math.ceil(n * p) - 1], 2) for p in (.50, .95)]
            print(kind, 'p50/p95 ms', *percentiles, flush=True)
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
    model = next((line for line in Path('/proc/cpuinfo').read_text().splitlines()
                  if line.startswith('model name')), 'unknown CPU')
    print(args.accel, model, '4 vCPU, 4096 MiB, 800x600', flush=True)
    with Guest(4, 'completion', root=out, system_image=disk, graphics=True,
               ram=4096, accel=args.accel, graphics_size=(800, 600), debug_exit=False) as guest:
        verify(guest, disk, out)


if __name__ == '__main__':
    main()
