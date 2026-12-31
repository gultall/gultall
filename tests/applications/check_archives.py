"""Drive archive operations in a copy of the live image with ordinary desktop input."""
import argparse
from contextlib import nullcontext
from dataclasses import replace
import io
from pathlib import Path
import shutil
import stat
import subprocess
import tarfile
import tempfile
import time
import zipfile

import disk_layout
from image.volumes import acl_value
from tests.accounts.check_runas_administrator import command, wait_file
from tests.applications.check_file_manager import (
    Manager, SIZE, close_welcome, launch_terminal, read_file, type_text, wait_dialog,
)
from tests.boot.check_installer import layout
from tests.desktop.check_launcher import replace_partition
from tests.desktop.check_launcher_helper import launcher
from tests.desktop.check_locking import boot, data_snapshot
from tests.kernel.check_graphics import pixel, read_ppm
from tests.storage.check_host_sharing import backend, wait_for
from tests.storage.check_removable_followup import format_volume

PAYLOAD = b"abcd" * 20000
BLOCK = bytes(range(256)) * 4096


def grow_data(disk, out):
    # Preserve the live account pairing and both copies of the GPT.
    table = layout(disk)
    esp, system, data = table.parts
    volume = disk_layout.extract_partition(disk, data, out / "data.img")
    subprocess.run(["e2fsck", "-fy", volume], check=True)
    subprocess.run(["resize2fs", volume, "768M"], check=True)
    data = replace(data, blocks=volume.stat().st_size // disk_layout.SECTOR)
    sectors = data.last + disk_layout.TABLE_SECTORS + 2
    prefix, suffix = replace(table, parts=(esp, system, data)).tables(sectors)
    with disk.open("r+b") as image:
        image.truncate(sectors * disk_layout.SECTOR)
        image.write(prefix)
        image.seek(-len(suffix), 2)
        image.write(suffix)
    replace_partition(disk, data, volume)


def verify_large(guest, disk, out):
    deadline = time.monotonic() + 3600
    while time.monotonic() < deadline:
        time.sleep(60)
        guest.capture("large-progress", display=1)
        assert "PANIC" not in guest.text()
        data = data_snapshot(disk, out, "witness.img", guest)
        listing = subprocess.check_output(["debugfs", "-R", "ls -p /home/user/space", data], text=True)
        print(listing.strip(), flush=True)
        if read_file(data, "/home/user/space/done", missing_ok=True) == b"complete":
            assert ".gultall-save-" not in listing
            with subprocess.Popen(["debugfs", "-R", "cat /home/user/space/big", data],
                                  stdout=subprocess.PIPE) as reader:
                for i in range(513):
                    assert reader.stdout.read(len(BLOCK)) == BLOCK, i
                assert reader.stdout.read(1) == b""
                assert reader.wait() == 0
            return
    raise AssertionError("Large extraction timed out")


def prepare(out, mode):
    disk = out / "live.img"
    subprocess.run(["cp", "--reflink=auto", "build/gultall-system.img", disk], check=True)
    _, system, _ = layout(disk).parts
    root = disk_layout.extract_partition(disk, system, out / "root.img")
    with zipfile.ZipFile(out / "ok.zip", "w") as z:
        z.writestr("first", b"stored-data")
        z.writestr("dir/second", PAYLOAD, zipfile.ZIP_DEFLATED)
        z.writestr("dir/third", b"extra")
    (out / "bad.zip").write_bytes((out / "ok.zip").read_bytes().replace(b"stored-data", b"broken-data"))
    with zipfile.ZipFile(out / "cancel.zip", "w", zipfile.ZIP_DEFLATED) as z:
        with z.open("first", "w") as f:
            for _ in range(32):
                f.write(bytes(1 << 20))
    with zipfile.ZipFile(out / "space.zip", "w", zipfile.ZIP_DEFLATED) as z:
        with z.open("large", "w") as f:
            for _ in range(65):
                f.write(bytes(1 << 20))
    with zipfile.ZipFile(out / "unsafe.zip", "w") as z:
        z.writestr("../escape", b"outside")
        z.writestr("/data/home/user/absolute", b"outside")
        link = zipfile.ZipInfo("link")
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        z.writestr(link, b"..")
        z.writestr("safe", b"inside")
    with tarfile.open(out / "project.tar.gz", "w:gz") as tar:
        info = tarfile.TarInfo("docs/notes")
        info.size = len(PAYLOAD)
        tar.addfile(info, io.BytesIO(PAYLOAD))
        folder = tarfile.TarInfo("empty")
        folder.type = tarfile.DIRTYPE
        tar.addfile(folder)
    if mode == "default":
        with zipfile.ZipFile(out / "unicode.zip", "w") as z:
            z.writestr("café/été.txt", b"holiday")
            z.writestr("abc", b"ascii")
        # The first file finishes before Esc. Skipping the last member
        # requires inflating its entire stream unless the decoder is stopped.
        with tarfile.open(out / "skip.tar.gz", "w:gz", compresslevel=1) as tar:
            small = tarfile.TarInfo("small")
            small.size = 1
            tar.addfile(small, io.BytesIO(b"1"))
            ignored = tarfile.TarInfo("ignored")
            ignored.size = 2 << 30
            with open("/dev/zero", "rb") as zeros:
                tar.addfile(ignored, zeros)
    if mode == "large":
        grow_data(disk, out)
        with zipfile.ZipFile(out / "large.zip", "w", zipfile.ZIP_DEFLATED) as z:
            with z.open("big", "w") as f:
                for _ in range(513):
                    f.write(BLOCK)
            z.writestr("done", b"complete")
    acl = out / "acl"
    acl.write_bytes(acl_value(False, 0o644))
    commands = []
    for src in [*out.glob("*.zip"), *out.glob("*.tar.gz")]:
        commands += [f'write "{src}" /{src.name}', f'ea_set -f {acl} /{src.name} trusted.gultall.acl']
    result = subprocess.run(["debugfs", "-w", "-f", "-", root], text=True, capture_output=True,
                            input="\n".join(commands) + "\n", check=True)
    if len(result.stderr.splitlines()) > 1:
        raise RuntimeError(result.stderr)
    replace_partition(disk, system, root)
    return disk


def check(out, disk, guest, mode):
    guest.wait("init: desktop ready", timeout=90)
    screen = launcher(guest)
    close_welcome(guest, screen, "welcome")
    launch_terminal(screen)
    command(guest, "mkdir src one two old broken unsafe tarout space && write old/first keep && "
                   "cp /ok.zip src && cp /project.tar.gz src && file-manager src")
    time.sleep(2)
    screen.chord("ctrl", "1")
    manager = Manager(screen, launch=False)

    def snap(label):
        time.sleep(1)
        guest.capture(label, display=1)

    def dialog(name, size=(448, 134)):
        wait_dialog(screen, (manager.x, manager.y), SIZE, size, name)

    def extract(folder, all_entries=True, destination=None):
        if all_entries:
            screen.chord("ctrl", "shift", "e")
        else:
            screen.chord("ctrl", "e")
        dialog("choose-" + folder, (520, 360))
        # The folder picker starts on its list. Move to the location field.
        for _ in range(3):
            screen.chord("shift", "tab")
        type_text(guest, destination or "/data/home/user/" + folder)
        screen.key("ret")
        time.sleep(.7)
        screen.key("ret")
        snap("extract-" + folder)

    def address(path):
        screen.chord("ctrl", "l")
        type_text(guest, path)
        screen.key("ret")
        snap("open-" + Path(path).name)

    def verify(path, expected):
        return wait_file(guest, disk, out, "/home/user/" + path, expected)

    if mode == "share":
        destination = "/mnt/host"

        def contents(name):
            path = out / "export" / name
            return path.read_bytes() if path.exists() else None

        address("/bad.zip")
        extract("external-corrupt", destination=destination)
        dialog("external-corrupt-error")
        screen.key("ret")
        assert contents("first") == b"keep"
        address("/ok.zip")
        extract("external", destination=destination)
        dialog("external-overwrite", (560, 316))
        screen.key("tab")
        screen.key("ret")
        wait_for(lambda: contents("dir/third") == b"extra", "nested external extraction")
        assert contents("first") == b"stored-data"
        assert contents("dir/second") == PAYLOAD
        return
    if mode == "large":
        address("/large.zip")
        extract("space")
        verify_large(guest, disk, out)
        return

    # The root and both archive levels have two rows. Wait for the
    # folder/file change before sending input to the new listing.
    def first_icon(label, color, timeout=15):
        x, y = manager.row_point(0)
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            image = read_ppm(guest.capture(label, display=1))
            if pixel(image, manager.x + x - 78, manager.y + y) == color:
                return
            time.sleep(.25)
        raise AssertionError(f"Timed out waiting for the {label} listing")

    folder_icon = bytes.fromhex("e8b74e")
    file_icon = bytes.fromhex("e2edf7")
    manager.wait_rows("archive-sources", 2)
    manager.double(0)
    first_icon("inside", folder_icon)
    manager.row(0)
    screen.key("ret")
    first_icon("nested", file_icon)
    manager.row(0)
    extract("one", False)
    data = verify("one/second", PAYLOAD)
    assert read_file(data, "/home/user/one/third", missing_ok=True) is None
    extract("two")
    verify("two/dir/second", PAYLOAD)
    verify("two/dir/third", b"extra")
    verify("two/first", b"stored-data")
    extract("old")
    dialog("overwrite", (560, 316))
    screen.key("ret")  # default Skip
    verify("old/dir/second", PAYLOAD)
    verify("old/first", b"keep")
    dialog("skipped")
    screen.key("ret")
    screen.chord("alt", "up")
    first_icon("archive-root", folder_icon)
    screen.chord("alt", "up")
    first_icon("back", file_icon)
    # The second row must open as an archive via the compound extension.
    manager.double(1)
    first_icon("tar", folder_icon)
    extract("tarout")
    verify("tarout/docs/notes", PAYLOAD)
    address("/bad.zip")
    extract("old")
    dialog("replace-corrupt", (560, 316))
    screen.key("tab")
    screen.key("ret")
    dialog("corrupt-overwrite")
    screen.key("ret")
    verify("old/first", b"keep")
    address("/ok.zip")
    extract("old")
    dialog("replace", (560, 316))
    screen.key("tab")
    screen.key("ret")
    verify("old/first", b"stored-data")
    # Skip the two existing files under dir.
    for i in range(2):
        dialog(f"skip-{i}", (560, 316))
        screen.key("ret")
        time.sleep(.5)
    dialog("done-skipping")
    screen.key("ret")
    address("/cancel.zip")
    extract("old")
    dialog("replace-cancel", (560, 316))
    screen.key("tab")
    screen.key("ret")
    time.sleep(.45)
    guest.capture("progress", display=1)
    screen.key("esc")
    dialog("cancelled")
    screen.key("ret")
    verify("old/first", b"stored-data")
    address("/space.zip")
    extract("space")
    dialog("insufficient-space")
    screen.key("ret")
    address("/bad.zip")
    extract("broken")
    dialog("corrupt")
    screen.key("ret")
    address("/unsafe.zip")
    dialog("omitted")
    screen.key("ret")  # omitted entries
    # Unselected unsafe entries must not raise an incomplete extraction
    # dialog. The next shortcut must still reach File Manager.
    manager.row(0)
    extract("one", False)
    verify("one/safe", b"inside")
    extract("unsafe")
    dialog("incomplete-all")
    screen.key("ret")
    data = verify("unsafe/safe", b"inside")
    for path in ("escape", "absolute", "unsafe/link", "broken/first", "space/large"):
        assert read_file(data, "/home/user/" + path, missing_ok=True) is None
    for folder in ("old", "broken", "space"):
        listing = subprocess.run(["debugfs", "-R", f"ls -p /home/user/{folder}", data],
                                 check=True, capture_output=True).stdout
        assert b".gultall-save-" not in listing, listing
    assert read_file(data, "/home/user/src/ok.zip") == (out / "ok.zip").read_bytes()
    address("/unicode.zip")
    extract("two")
    verify("two/café/été.txt", b"holiday")
    verify("two/abc", b"ascii")
    address("/skip.tar.gz")
    # Indexing must skip 2 GiB of compressed zeros before replacing the
    # two rows from unicode.zip. Start the cancellation timer only afterward.
    first_icon("skip-indexed", file_icon, timeout=180)
    manager.wait_rows("skip-ready", 2)
    manager.row(1)
    extract("one", False)
    # A slow guest can still be starting the decoder after the picker
    # closes. Establish that extraction reached the member we want to keep.
    verify("one/small", b"1")
    # Progress can now be foreground. Esc belongs to the browser.
    screen.click(manager.x + 70, manager.y - 12)
    start = time.monotonic()
    screen.key("esc")
    dialog("cancelled-skip")
    assert time.monotonic() - start < 4, "Esc waited for the skipped member"
    screen.key("ret")
    data = verify("one/small", b"1")
    assert read_file(data, "/home/user/one/ignored", missing_ok=True) is None
    address("/ok.zip")
    first_icon("reopened", folder_icon)
    manager.wait_rows("after-cancel", 2)
    assert "PANIC" not in guest.text()


def check_usb(out, image, filesystem):
    from tests.applications.check_file_manager import dialog_active, dialog_origin, manager_origin
    from tests.kernel.check_graphics import capture_when
    from tests.storage.check_removable_cut_confirm import key_combo, key_tap, launch_search, type_keys
    from tests.storage.check_removable_hotplug import boot as usb_boot, insert, policy_image
    from tests.storage.check_removable_transfers import contents, navigate

    fat = out / "usb.fat"
    format_volume(fat, filesystem)
    if filesystem == "fat32":
        (out / "first").write_bytes(b"keep")
        subprocess.run(["mcopy", "-i", fat, out / "first", "::/first"], check=True)
    with usb_boot(out, "run", policy_image(image, out, None), (), "tcg") as guest:
        guest.wait("init: desktop ready", timeout=90)
        mount = "/mnt/" + Path(insert(guest, fat, "archiveusb")).name
        guest.wait(f"mountd: mounted {mount} read-write", timeout=45)
        time.sleep(1)
        key_tap(guest, "esc")
        launch_search(guest, "file manager")
        opened = capture_when(guest, "manager", lambda im: manager_origin(im) is not None)
        origin = manager_origin(opened)

        def wait_modal(label, size):
            point = dialog_origin(origin, SIZE, size)
            capture_when(guest, label, lambda im: dialog_active(im, point, size))

        navigate(guest, "/ok.zip")
        guest.capture("opened")
        key_combo(guest, "ctrl", "shift", "e")
        wait_modal("picker", (520, 360))
        for _ in range(3):
            key_combo(guest, "shift", "tab")
        type_keys(guest, mount + "\n")
        time.sleep(1)
        guest.capture("choose")
        key_tap(guest, "ret")
        time.sleep(2)
        if filesystem == "fat32":
            wait_modal("overwrite", (560, 316))
            key_tap(guest, "tab")
            key_tap(guest, "ret")
        time.sleep(4)
        guest.capture("result")
        if filesystem == "exfat":
            # Read the files back through the guest's exFAT driver.
            launch_search(guest, "terminal")
            time.sleep(1)
            type_keys(guest, f"cp {mount}/first .\n")
            time.sleep(.5)
            type_keys(guest, f"cp -r {mount}/dir .\n")
            time.sleep(2)
            guest.capture("readback")
            for name, expected in (("first", b"stored-data"), ("dir/second", PAYLOAD), ("dir/third", b"extra")):
                wait_file(guest, out / "system.img", out, "/home/user/" + name, expected)
    if filesystem == "fat32":
        assert contents(fat, "first") == b"stored-data"
        assert contents(fat, "dir/second") == PAYLOAD
        assert contents(fat, "dir/third") == b"extra"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--volume", choices=("default", "large", "share", "fat32", "exfat"),
                        default="default", help="large tests a 513 MiB file on an enlarged ext4 disk")
    mode = parser.parse_args().volume
    output = Path(tempfile.mkdtemp(prefix="archives-", dir=Path("build").resolve()))
    print(output, flush=True)
    image = prepare(output, mode)
    share = nullcontext((None, None))
    if mode == "share":
        export = output / "export"
        export.mkdir()
        (export / "first").write_bytes(b"keep")
        share = backend(shutil.which("virtiofsd") or "/usr/libexec/virtiofsd",
                        export, output / "virtiofsd.log")
    if mode in ("fat32", "exfat"):
        check_usb(output, image, mode)
    else:
        with share as (_, socket), boot(image, output, "run", "tcg", host_share_socket=socket) as vm:
            check(output, image, vm, mode)
    print("Archive browsing and extraction passed")
