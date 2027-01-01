"""Reclaim a private project from a different installation on disposable USB media."""
import argparse
from pathlib import Path
import shutil
import subprocess
import time
from uuid import uuid4

import disk_layout
from gultall import acl_value
from tests.accounts.check_runas_administrator import command, wait_file
from tests.applications.check_file_manager import Manager, wait_dialog, SIZE, PROPS_SIZE
from tests.kernel.check_graphics import mouse, button
from tests.hardware.check_usb_boot import boot, terminal, layout


def media(out):
    tree = out / 'tree'
    project = tree / 'Hello'
    (project / 'forms').mkdir(parents=True)
    (project / 'forms/main.ts').write_text('recovered')
    (project / 'project.json').write_text('{}')
    (project / '.folder.jsonc').write_text('{}')
    (tree / 'outside').write_text('untouched')
    (tree / 'linux').write_text('mapped')
    (project / 'alias').symlink_to('../outside')
    vol = out / 'Files.ext4'
    subprocess.run(['mkfs.ext4', '-q', '-F', '-b', '4096', '-L', 'Files',
                    '-d', tree, vol, '65536'], check=True)
    owner = uuid4().bytes
    # A Linux-formatted private volume belongs to uid 1000, not Administrator.
    commands = ['set_inode_field / mode 040700', 'set_inode_field / uid 1000']
    for i, path in enumerate(tree.rglob('*')):
        if path.is_symlink():
            continue
        # Avoid importing host SELinux labels into the native ACL fixture.
        commands.append(f'ea_rm /{path.relative_to(tree)} security.selinux')
        if path == tree / 'linux':
            commands.extend(['set_inode_field /linux uid 1000', 'set_inode_field /linux mode 0100600'])
            continue
        acl = out / f'foreign-{i}'
        acl.write_bytes(acl_value(path.is_dir(), 0o700 if path.is_dir() else 0o600, owner))
        commands.append(f'ea_set -f {acl} /{path.relative_to(tree)} trusted.gultall.acl')
    subprocess.run(['debugfs', '-w', '-f', '-', vol], input='\n'.join(commands) + '\n',
                   text=True, check=True)
    return disk_layout.create_image(out / 'Files.img', uuid4(),
                                    [(disk_layout.LINUX, uuid4(), 'Files', vol)])


def verify(image, out):
    out.mkdir(parents=True)
    disk = out / 'system.img'
    shutil.copyfile(image, disk)
    folder = '/mnt/Files/Hello'
    source = folder + '/forms/main.ts'
    def recursive(flag):
        return f'runas Administrator chown {flag} user {folder}'

    with boot(out, 'reclaim', disk, 'tcg', direct=True, other=media(out)) as guest:
        _, screen = terminal(guest, layout(disk).parts[2].identity, hub=False)
        guest.wait('mountd: mounted /mnt/Files read-write')

        def expect(name, value=b'yes'):
            wait_file(guest, disk, out, '/home/user/' + name, value, timeout=30)

        command(guest, 'file-manager /mnt/Files')
        manager = Manager(screen, launch=False)
        x, y = manager.row_point(0)
        screen.move(manager.x + x, manager.y + y)
        for pressed in (True, False):
            mouse(guest, button(pressed, 'right'), display=1)
        # Properties is the last menu item, even if optional actions are absent.
        for _ in range(12):
            screen.key('down')
        screen.key('ret')
        wait_dialog(screen, (manager.x, manager.y), SIZE, PROPS_SIZE, 'properties')
        screen.key('esc')
        time.sleep(.5)
        screen.chord('alt', 'f4')
        time.sleep(.6)
        command(guest, f'cat {source} || write ~/private yes')
        expect('private')
        command(guest, f'chown user {folder} || write ~/denied yes')
        expect('denied')
        outside = '/mnt/Files/outside'
        command(guest, f'chmod 644 {outside} || write ~/chmod-denied yes')
        expect('chmod-denied')
        command(guest, f'runas Administrator chmod 644 {outside} && cat {outside} > ~/readable')
        guest.wait('init: trusted runas prompt ready')
        command(guest, 'password')
        expect('readable', b'untouched')
        command(guest, 'cat /mnt/Files/linux > ~/before')
        expect('before', b'mapped')
        command(guest, 'chmod 644 /mnt/Files/linux || write ~/no-native-owner yes')
        expect('no-native-owner')
        command(guest, 'runas Administrator chmod 600 /mnt/Files/linux && cat /mnt/Files/linux > ~/after')
        expect('after', b'mapped')
        command(guest, f'runas Administrator chmod 600 {outside} && write ~/restored yes')
        expect('restored')
        command(guest, f'cat {outside} || write ~/still-private yes')
        expect('still-private')
        # Match shell completion on the ThinkPad. No confirmation input.
        command(guest, recursive('-R') + '/ && write ~/done yes')
        expect('done')
        command(guest, f'cat {source} > ~/result')
        expect('result', b'recovered')
        command(guest, 'cat /mnt/Files/outside || write ~/isolated yes')
        expect('isolated')
        # Single-item transfer must work through the private mount root too.
        # Before a transfer Administrator can inspect, but cannot read a private file.
        command(guest, f'runas Administrator cat {outside} || write ~/no-read yes')
        expect('no-read')
        command(guest, f'runas Administrator chown Administrator {outside} && write ~/taken yes')
        expect('taken')
        command(guest, f'runas Administrator cat {outside} > ~/as-admin')
        expect('as-admin', b'untouched')
        command(guest, f'runas Administrator chown user {outside} && cat {outside} > ~/returned')
        expect('returned', b'untouched')
        command(guest, f'chown Administrator {outside} || write ~/no-gift yes')
        expect('no-gift')
        command(guest, f'chown user {source} && chmod 644 {source} && acl get {source} > ~/policy')
        time.sleep(1)
        command(guest, "grep 'owner=rwm world=rm' ~/policy && write ~/edited yes")
        expect('edited')
        command(guest, 'runas Administrator chown --reclaim user /data/shared || write ~/protected yes')
        expect('protected')
        command(guest, f'runas Administrator chown -R Administrator {source} && write ~/file yes')
        expect('file')
        command(guest, f'runas Administrator chown user -R {folder}/ && chmod 600 {source} && write ~/back yes')
        expect('back')
        command(guest, recursive('--recurse') + '// && write ~/long yes')
        expect('long')
        assert 'USER_FAULT' not in guest.text()
    print('USB project recovery passed')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('image', type=Path)
    parser.add_argument('output', type=Path)
    args = parser.parse_args()
    verify(args.image, args.output.resolve())
