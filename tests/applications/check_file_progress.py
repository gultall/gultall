"""Exercise File Manager's progress window on a disposable live disk."""
from pathlib import Path
import subprocess
import tempfile
import time

import disk_layout
from image.volumes import acl_value
from tests.accounts.check_runas_administrator import command, wait_file
from tests.applications.check_file_manager import (
    FACE, Manager, close_welcome, dialog_active, launch_terminal, read_file, wait_dialog, manager_origins,
)
from tests.boot.check_installer import layout
from tests.desktop.check_terminal import type_text
from tests.desktop.check_launcher import replace_partition
from tests.desktop.check_launcher_helper import launcher
from tests.desktop.check_locking import boot, data_snapshot
from tests.kernel.check_graphics import pixel


PAYLOAD = bytes(range(256)) * (32 * 1024)


def prepare(out, payload=None):
    disk = out / "live.img"
    subprocess.run(["cp", "--reflink=auto", "build/gultall-system.img", disk], check=True)
    system = layout(disk).parts[1]
    root = disk_layout.extract_partition(disk, system, out / "root.img")
    (out / "file").write_bytes(PAYLOAD if payload is None else payload)
    (out / "end").write_bytes(b"complete")
    (out / "acl").write_bytes(acl_value(False, 0o644))
    (out / "folder").write_bytes(acl_value(True, 0o755))
    commands = ["mkdir /source", f"ea_set -f {out}/folder /source trusted.gultall.acl"]
    for src, name in (("file", "FOO.BAR"), ("end", "ZZZ")):
        commands.extend([f"write {out}/{src} /source/{name}",
                         f"ea_set -f {out}/acl /source/{name} trusted.gultall.acl"])
    result = subprocess.run(["debugfs", "-w", "-f", "-", root], text=True, capture_output=True,
                            input="\n".join(commands) + "\n", check=True)
    assert result.stdout.count("Allocated inode:") == 2, result
    replace_partition(disk, system, root)
    # One selected root contains many descendants on the writable volume.
    part = layout(disk).parts[2]
    data = disk_layout.extract_partition(disk, part, out / "data.img")
    (out / "writable").write_bytes(acl_value(True, 0o777))
    commands = []
    # Many small directories force a batch to cross directory boundaries.
    # Include nested and empty folders as well as siblings.
    folders = [f"/prune/tree/d{i}" for i in range(120)]
    for path in ["/prune", "/prune/tree"] + folders + [d + "/sub" for d in folders]:
        commands.extend([f"mkdir {path}", f"ea_set -f {out}/writable {path} trusted.gultall.acl"])
    for i in range(600):
        folder = folders[i // 5]
        if i % 10 < 3:
            folder += "/sub"
        path = f"{folder}/item{i}"
        content = "file" if i == 0 and payload is None else "end"
        commands.extend([f"write {out}/{content} {path}", f"ea_set -f {out}/acl {path} trusted.gultall.acl"])
    # debugfs has no socket command. Change a FIFO's mode and let e2fsck
    # update the directory entry type on this disposable partition.
    commands.extend(["cd /prune/tree/d0/sub", "mknod pipe p", "mknod character c 1 3",
                     "mknod block b 8 1", "mknod daemon-updater.sock p",
                     "set_inode_field daemon-updater.sock mode 0140755"])
    for name in ("pipe", "character", "block", "daemon-updater.sock"):
        commands.append(f"ea_set -f {out}/acl {name} trusted.gultall.acl")
    commands.extend([f"write {out}/end after", f"ea_set -f {out}/acl after trusted.gultall.acl"])
    result = subprocess.run(["debugfs", "-w", "-f", "-", data], text=True, capture_output=True,
                            input="\n".join(commands) + "\n", check=True)
    assert result.stdout.count("Allocated inode:") == 605, result.stderr[:500]
    repair = subprocess.run(["e2fsck", "-fy", data], capture_output=True)
    assert repair.returncode == 1 and b"daemon-updater.sock" in repair.stdout, repair
    subprocess.run(["e2fsck", "-fn", data], check=True, capture_output=True)
    replace_partition(disk, part, data)
    return disk


def change_directory(screen, path):
    # Leave time to paint the address selection and each edit on software CPUs.
    screen.chord("ctrl", "l")
    time.sleep(.35)
    for char in path:
        type_text(screen.guest, char)
        time.sleep(.07)
    screen.key("ret")


def check(guest, disk, out):
    guest.wait("init: desktop ready", timeout=120)
    screen = launcher(guest)
    close_welcome(guest, screen, "welcome")
    launch_terminal(screen)
    time.sleep(1)
    command(guest, "ls -l /data/prune/tree/d0/sub > listing && echo ready > listed")
    snapshot = wait_file(guest, disk, out, "/home/user/listed", b"ready")
    lines = read_file(snapshot, "/home/user/listing").splitlines()
    kinds = {line.split()[-1]: line[:1] for line in lines if line.strip()}
    for name, kind in [(b"daemon-updater.sock", b"s"), (b"pipe", b"p"),
                       (b"character", b"c"), (b"block", b"b")]:
        assert kinds.get(name) == kind, lines
    command(guest, "mkdir dest stopped one two three four swap mixed && mkdir swap/tree && write swap/tree/original keep")
    time.sleep(.5)
    command(guest, "write stopped/AAA keep && file-manager /data/prune/tree/d0 && echo forwarded > forwarded")
    manager = Manager(screen, launch=False)
    screen.chord("ctrl", "1")
    manager.wait_rows("mixed-source", 3)
    time.sleep(.6)
    manager.row(0)  # sub contains regular files on both sides of four special entries
    screen.chord("ctrl", "c")
    time.sleep(.6)
    change_directory(screen, "/data/home/user/mixed")
    time.sleep(.9)
    screen.chord("ctrl", "v")
    # Indeterminate progress is only one fifth of the bar. A longer fill
    # proves a socket did not discard the estimate for the entire folder.
    screen.see("mixed-progress", lambda im: bytes.fromhex("399676") * 90 in im[2])
    wait_file(guest, disk, out, "/home/user/mixed/sub/item0", PAYLOAD, timeout=180)
    parent = (manager.x, manager.y)
    wait_dialog(screen, parent, (704, 424), (560, 316), "skip-one")
    screen.key("ret")
    time.sleep(.8)
    wait_dialog(screen, parent, (704, 424), (560, 316), "skip-rest")
    screen.key("tab")
    screen.key("ret")
    snap = wait_file(guest, disk, out, "/home/user/mixed/sub/after", b"complete")
    for name in ("pipe", "character", "block", "daemon-updater.sock"):
        assert read_file(snap, "/home/user/mixed/sub/" + name, missing_ok=True) is None
    change_directory(screen, "/source")
    time.sleep(.8)
    manager.wait_rows("source", 2)
    # Launch returns while the host still owns the visible browser.
    wait_file(guest, disk, out, "/home/user/forwarded", b"forwarded")
    # The third task follows Terminal and File Manager on the 800x600 desktop.
    def active(image):
        return pixel(image, 530, 575) == bytes.fromhex("264e8c")

    green = bytes.fromhex("399676")

    def expanded(im):
        offset = im[2].find(green * 30)
        if offset < 0 or not active(im):
            return False
        y, x = divmod(offset // 3, im[0])
        # Expanded controls are 114 pixels below the progress bar.
        return (y + 118 < im[1] and pixel(im, x + 10, y + 96) == FACE
                and pixel(im, x + 10, y + 118) != FACE)

    manager.row(0)
    screen.chord("ctrl", "a")
    screen.chord("ctrl", "c")
    time.sleep(.6)
    change_directory(screen, "/data/home/user/dest")
    screen.see("empty-destination", lambda im: pixel(im, manager.x + 142, manager.y + 129) == FACE)
    time.sleep(.5)
    screen.chord("ctrl", "v")

    screen.see("compact", lambda im: active(im) and bytes.fromhex("399676") * 3 in im[2])
    screen.key("ret")
    screen.see("details", expanded)
    screen.chord("alt", "f4")
    screen.see("hidden", lambda im: pixel(im, 530, 575) == bytes.fromhex("172132"))
    screen.click(490, 579)
    screen.see("restored", expanded)
    screen.chord("alt", "f4")
    snapshot = wait_file(guest, disk, out, "/home/user/dest/ZZZ", b"complete", timeout=180)
    assert read_file(snapshot, "/home/user/dest/FOO.BAR") == PAYLOAD
    manager.wait_rows("finished", 2)

    # Leave a name conflict open in another browser. The first browser
    # must still service input and frame acknowledgements beyond a peer timeout.
    screen.chord("ctrl", "n")
    screen.see("sibling-task", active)
    sibling = Manager(screen, launch=False)
    # A visible strip of the first browser can match the toolbar pattern.
    im = screen.see("sibling-front", lambda im: any(x > manager.x for x, _ in manager_origins(im)))
    sibling.x, sibling.y = next((x, y) for x, y in manager_origins(im) if x > manager.x)
    sibling.wait_rows("sibling-folder", 2)
    screen.chord("ctrl", "v")
    wait_dialog(screen, (sibling.x, sibling.y), (704, 424), (560, 316), "sibling-conflict")
    screen.click(345, 579)
    manager.wait_rows("parent-active", 2)
    time.sleep(5.5)
    change_directory(screen, "/data/home/user/stopped")
    manager.wait_rows("still-responsive", 1)
    screen.click(510, 579)
    wait_dialog(screen, (sibling.x, sibling.y), (704, 424), (560, 316), "still-pending")
    screen.key("esc")
    sibling.wait_rows("dismissed", 2)
    screen.chord("alt", "f4")
    screen.see("sibling-closed", lambda im: not active(im))
    time.sleep(.5)

    # Reuse the clipboard batch. Only Cancel should discard the queued file.
    screen.chord("ctrl", "v")
    screen.see("second-batch", lambda im: active(im) and bytes.fromhex("399676") * 3 in im[2])
    # The browser loop is inside Rename. Cancel must still reach the worker
    # and retire its progress row before the browser can collect the result.
    screen.chord("alt", "f4")
    screen.see("second-hidden", lambda im: not active(im))
    manager.row(0)
    screen.key("f2")
    wait_dialog(screen, (manager.x, manager.y), (704, 424), (500, 173), "rename")
    screen.click(490, 579)
    screen.see("second-restored", active)
    screen.key("tab")
    screen.key("ret")
    screen.see("cancelled", lambda im: not active(im))
    wait_dialog(screen, (manager.x, manager.y), (704, 424), (500, 173), "rename-still-open")
    screen.key("esc")
    manager.wait_rows("partial-copy", 2)
    # As in wait_file, the first host snapshot can catch a checkpoint
    # between inode and data writes. Wait for the partial prefix to settle.
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        time.sleep(.5)
        snapshot = data_snapshot(disk, out, "cancelled.img", guest)
        partial = read_file(snapshot, "/home/user/stopped/FOO.BAR", missing_ok=True)
        assert read_file(snapshot, "/home/user/stopped/ZZZ", missing_ok=True) is None
        if partial and len(partial) < len(PAYLOAD) and PAYLOAD.startswith(partial):
            break
    else:
        raise AssertionError("Cancelled copy did not leave the expected prefix")

    replacement(guest, disk, out, manager)
    parallel(guest, disk, out, manager, "one", "two", False)
    # Removing one tree must make determinate progress before its root
    # disappears. Inspect the actual green fill in the guest.
    change_directory(screen, "/data/prune")
    time.sleep(.8)
    manager.wait_rows("delete-root", 1)
    time.sleep(.6)
    manager.row(0)
    screen.chord("shift", "delete")
    x, y = wait_dialog(screen, (manager.x, manager.y), (704, 424), (448, 156), "delete-tree")
    def flushes():
        return sum(dev["stats"]["flush_operations"] for dev in guest.qmp("query-blockstats"))

    before_delete = flushes()
    screen.click(x + 170, y + 130)
    screen.see("deleting", lambda im: active(im) and green * 8 in im[2])
    screen.key("ret")
    screen.see("delete-details", expanded)
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        snapshot = data_snapshot(disk, out, "deleting.img", guest)
        result = subprocess.run(["debugfs", "-R", "stat /prune/tree", snapshot],
                                text=True, capture_output=True, check=True)
        if "File not found" in result.stderr:
            break
        time.sleep(1)
    else:
        raise AssertionError("Recursive delete never removed the root")
    screen.see("deleted", lambda im: not active(im))
    screen.see("tree-gone", lambda im: pixel(im, manager.x + 142, manager.y + 129) == FACE)

    # A per-entry journal commit alone exceeds this budget on the 600-file
    # tree. Allow room for background cleanup and unrelated desktop writes.
    delete_flushes = flushes() - before_delete
    assert 0 < delete_flushes < 1500, delete_flushes

    parallel(guest, disk, out, manager, "three", "four", True)


def replacement(guest, disk, out, manager):
    # Exchange the selected directory while the confirmation is visible.
    # The scan will see the new name, but deletion must reject its identity.
    screen = manager.screen
    change_directory(screen, "/data/home/user/swap")
    time.sleep(.8)
    manager.wait_rows("original-tree", 1)
    manager.row(0)
    screen.chord("shift", "delete")
    parent = (manager.x, manager.y)
    wait_dialog(screen, parent, (704, 424), (448, 156), "replace-confirm")
    screen.click(135, 578)
    time.sleep(.6)
    command(guest, "mv swap/tree swap/saved && mkdir swap/tree && write swap/tree/keep safe")
    wait_file(guest, disk, out, "/home/user/swap/tree/keep", b"safe")
    screen.chord("alt", "tab")
    x, y = wait_dialog(screen, parent, (704, 424), (448, 156), "replace-return")
    screen.click(x + 170, y + 130)
    # The confirmation and error have identical title widths. Wait for the
    # former to disappear so its title cannot satisfy the error check.
    screen.see("confirmed", lambda im: not dialog_active(im, (x, y), (448, 156)))
    wait_dialog(screen, parent, (704, 424), (448, 112), "changed-entry")
    snapshot = data_snapshot(disk, out, "replaced.img", guest)
    assert read_file(snapshot, "/home/user/swap/tree/keep") == b"safe"
    assert read_file(snapshot, "/home/user/swap/saved/original") == b"keep"
    screen.key("esc")
    manager.wait_rows("both-folders", 2)
    time.sleep(.5)


def parallel(guest, disk, out, manager, first, second, sibling):
    # The two copies share progress whether they originate in one browser or two.
    screen = manager.screen
    change_directory(screen, "/data/home/user/" + first)
    time.sleep(.8)
    if sibling:
        screen.chord("ctrl", "n")
        screen.see("other-browser", lambda im: pixel(im, 530, 575) == bytes.fromhex("264e8c"))
        time.sleep(1)
    change_directory(screen, "/data/home/user/" + second)
    time.sleep(.8)
    screen.chord("ctrl", "v")
    time.sleep(.5)
    if sibling:
        screen.click(345, 579)
    else:
        manager.click(20, 46)  # Back while the first copy is still active
    time.sleep(.5)
    screen.chord("ctrl", "v")

    def two_jobs(im):
        # Find the determinate bar, then the center button below it.
        offset = im[2].find(bytes.fromhex("399676") * 3)
        if offset < 0:
            return False
        y, x = divmod(offset // 3, im[0])
        return (x + 185 < im[0] and y + 42 < im[1]
                and pixel(im, x + 145, y + 42) != FACE)

    screen.see("two-browsers" if sibling else "same-browser", two_jobs)
    screen.key("tab")
    screen.key("tab")
    screen.key("ret")
    time.sleep(.5)
    screen.key("tab")
    screen.key("ret")
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        time.sleep(1)
        snapshot = data_snapshot(disk, out, "parallel.img", guest)
        paths = [f"/home/user/{folder}/" for folder in (first, second)]
        done = [path for path in paths if read_file(snapshot, path + "ZZZ", missing_ok=True) == b"complete"]
        assert len(done) < 2, "Cancel missed both jobs"
        if done:
            assert read_file(snapshot, done[0] + "FOO.BAR") == PAYLOAD
            other = next(path for path in paths if path != done[0])
            prefix = read_file(snapshot, other + "FOO.BAR", missing_ok=True)
            assert prefix and len(prefix) < len(PAYLOAD) and PAYLOAD.startswith(prefix)
            return
    raise AssertionError("The independent copy did not finish")


def races(guest, disk, out):
    guest.wait("init: desktop ready", timeout=120)
    screen = launcher(guest)
    close_welcome(guest, screen, "welcome")
    launch_terminal(screen)
    time.sleep(1)
    # Both the forwarded browser and the local command must use the shell cwd.
    for line in ("mkdir demo", "write marker home", "cd demo", "write marker child", "file-manager ."):
        command(guest, line)
        time.sleep(.55)
    manager = Manager(screen, launch=False)
    screen.chord("ctrl", "1")
    manager.wait_rows("relative-folder", 1)
    screen.chord("alt", "f4")
    time.sleep(1)
    command(guest, "file-manager --desktop-delete marker")
    time.sleep(2)
    guest.capture("relative-delete", display=1)
    screen.key("left")
    screen.key("ret")
    time.sleep(2)
    snap = data_snapshot(disk, out, "relative.img", guest)
    assert read_file(snap, "/home/user/marker") == b"home"
    assert read_file(snap, "/home/user/demo/marker", missing_ok=True) is None

    command(guest, "mkdir dest && mkdir dest/small && write dest/small/FOO.BAR shorter && file-manager /source")
    manager = Manager(screen, launch=False)
    screen.chord("ctrl", "1")
    manager.wait_rows("large-source", 2)
    # The third launch can be partly off screen. Keep both edges of the
    # child dialogs visible for the title-bar checks.
    screen.drag(manager.x + 110, manager.y - 15, 147, 50)
    manager.x, manager.y = 37, 65
    screen.see("positioned", lambda im: dialog_active(im, (37, 65), (704, 424)))
    manager.row(0)
    screen.chord("ctrl", "a")
    screen.chord("ctrl", "c")
    time.sleep(.7)
    change_directory(screen, "/data/home/user/demo/dest")
    manager.wait_rows("ready", 1)
    time.sleep(.6)
    screen.chord("ctrl", "v")
    # Block the browser before progress becomes visible.
    time.sleep(.8)
    manager.row(0)
    screen.key("f2")
    parent = (manager.x, manager.y)
    wait_dialog(screen, parent, (704, 424), (500, 173), "early-rename")
    screen.see("progress-during-rename", lambda im: bytes.fromhex("399676") * 5 in im[2])
    screen.chord("alt", "f4")
    wait_dialog(screen, parent, (704, 424), (500, 173), "still-renaming")
    screen.key("esc")
    time.sleep(.5)

    # Overwrite the same destination while the first copy still owns it.
    manager.double(0)
    time.sleep(.7)
    manager.wait_rows("small-source", 1)
    manager.row(0)
    screen.chord("ctrl", "c")
    time.sleep(.6)
    manager.click(20, 46)
    time.sleep(.65)
    screen.chord("ctrl", "v")
    wait_dialog(screen, parent, (704, 424), (560, 316), "overwrite")
    folder = "/home/user/demo/dest/"
    snap = data_snapshot(disk, out, "active.img", guest)
    assert 0 < len(read_file(snap, folder + "FOO.BAR")) < len(PAYLOAD) * 3
    screen.key("tab")
    screen.key("ret")
    wait_file(guest, disk, out, folder + "ZZZ", b"complete", timeout=180)
    wait_file(guest, disk, out, folder + "FOO.BAR", b"shorter")


def check_races():
    output = Path(tempfile.mkdtemp(prefix="file-races-", dir=Path("build").resolve()))
    print(output, flush=True)
    image = prepare(output, PAYLOAD * 3)
    with boot(image, output, "run", "tcg") as vm:
        races(vm, image, output)


if __name__ == "__main__":
    output = Path(tempfile.mkdtemp(prefix="file-progress-", dir=Path("build").resolve()))
    print(output, flush=True)
    image = prepare(output)
    with boot(image, output, "run", "tcg") as vm:
        check(vm, image, output)
    print("Forwarding, recursive deletion, concurrent copies, taskbar restore and cancellation passed", flush=True)
    check_races()
    print("Relative launch and deletion, early Rename and concurrent overwrite passed")
