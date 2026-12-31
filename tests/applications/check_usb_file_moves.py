"""Cut a folder between removable ext4 volumes and recover a mid-move snapshot."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from uuid import uuid4

from tests.hardware.check_usb_boot import boot, terminal, layout
from tests.applications import check_file_progress as t
from tests.storage.check_removable_hotplug import insert


def create(out, label):
    root = out / label
    root.mkdir()
    if label == 'Files':
        folder = root / 'codex'
        sub = folder / 'sub'
        sub.mkdir(parents=True)
        sub.chmod(0o777)
        folder.chmod(0o777)
        (sub / 'aaa').write_bytes(t.PAYLOAD[:131072])
        os.mkfifo(sub / 'pipe')
        (sub / 'link').symlink_to('aaa')
        (sub / 'zzzz').write_bytes(b'done')
        (folder / 'empty').mkdir()
        (root / 'marker').write_bytes(b'move-me')
        (sub / 'zzzzz').write_bytes(b'must stay on source')
    else:
        sub = root / 'codex' / 'sub'
        sub.mkdir(parents=True)
        sub.chmod(0o777)
        sub.parent.chmod(0o777)
        (sub / 'zzzzz').write_bytes(b'original')
        (sub / 'zzzzz').chmod(0o666)
        os.link(sub / 'zzzzz', sub / 'alias')
    vol = out / (label + '.ext4')
    subprocess.run(['mkfs.ext4', '-q', '-F', '-b', '4096', '-L', label,
                    '-d', root, vol, '65536'], check=True)
    subprocess.run(['debugfs', '-w', '-R', 'set_inode_field / mode 040777', vol], check=True)
    return t.disk_layout.create_image(out / (label + '.img'), uuid4(),
                                      [(t.disk_layout.LINUX, uuid4(), label, vol)])


def snapshot(out, disk, prefix):
    return t.disk_layout.extract_partition(disk, layout(disk).parts[0], out / (prefix + disk.name))


def recover(image):
    status = subprocess.run(['e2fsck', '-fy', image]).returncode
    assert status in (0, 1), status
    subprocess.run(['e2fsck', '-fn', image], check=True)


def exists(image, name):
    result = subprocess.run(['debugfs', '-R', 'stat ' + name, image], check=True, capture_output=True)
    assert b'Inode:' in result.stdout or b'File not found' in result.stderr, result
    return b'Inode:' in result.stdout


def main(out, image):
    print(out, flush=True)
    disk = out / 'system.img'
    shutil.copyfile(image, disk)
    src = create(out, 'Files')
    dest = create(out, 'Backup')
    with boot(out, 'run', disk, 'tcg', direct=True, other=src) as g:
        _, s = terminal(g, layout(disk).parts[2].identity, hub=False)
        insert(g, dest, 'dest')
        for name in ('Backup', 'Files'):
            g.wait('mountd: mounted /mnt/' + name + ' read-write')
        t.command(g, 'mv /mnt/Files/marker /mnt/Backup/marker')
        time.sleep(1)
        t.command(g, 'file-manager /mnt/Files')
        m = t.Manager(s, launch=False)
        s.chord('ctrl', '1')
        m.wait_rows('src', 2)
        time.sleep(1)
        m.row(0)
        time.sleep(.5)
        s.chord('ctrl', 'x')
        time.sleep(.6)
        s.click(195, 532)
        time.sleep(.9)
        m.wait_rows('target', 3)
        s.chord('ctrl', 'v')
        time.sleep(.8)
        t.wait_dialog(s, (m.x, m.y), (704, 424), (560, 296), 'confirm-move')
        s.key('tab')
        s.key('ret')
        time.sleep(2)
        t.wait_dialog(s, (m.x, m.y), (704, 424), (560, 316), 'move-error')
        g.capture('paused', display=1)
        g.qmp('stop')
        paused = [snapshot(out, d, 'paused') for d in (src, dest)]
        g.qmp('cont')
        s.key('tab')
        s.key('ret')
        # Skip All covers errors, but a collision still requires approval.
        # An approved overwrite must not truncate a multiply linked file.
        time.sleep(1)
        t.wait_dialog(s, (m.x, m.y), (704, 424), (560, 316), 'overwrite-alias')
        s.key('tab')
        s.key('ret')
        time.sleep(3)
        g.capture('moved', display=1)
    source, target = [snapshot(out, d, 'final') for d in (src, dest)]
    for part in [*paused, source, target]:
        recover(part)
    assert not exists(source, '/marker')
    assert t.read_file(target, '/marker') == b'move-me'
    path = '/codex/sub/aaa'
    assert not exists(paused[0], path)
    assert t.read_file(paused[1], path) == t.PAYLOAD[:131072]
    assert t.read_file(target, path) == t.PAYLOAD[:131072]
    assert t.read_file(target, '/codex/sub/zzzz') == b'done'
    for name in (path, '/codex/sub/zzzz', '/codex/empty'):
        assert not exists(source, name), name
    assert exists(target, '/codex/empty')
    assert t.read_file(source, '/codex/sub/zzzzz') == b'must stay on source'
    for name in ('zzzzz', 'alias'):
        assert t.read_file(target, '/codex/sub/' + name) == b'original'
    for name in ('link', 'pipe'):
        assert exists(source, '/codex/sub/' + name)
        assert not exists(target, '/codex/sub/' + name)
    print('USB folder move and interrupted move recovery passed')


if __name__ == '__main__':
    main(Path(tempfile.mkdtemp(prefix='usb-move-', dir=Path('build').resolve())), sys.argv[1])
