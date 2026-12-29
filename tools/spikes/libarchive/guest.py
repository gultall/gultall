"""Run with PYTHONPATH=tools:. python3 tools/spikes/libarchive/guest.py."""
import io
from pathlib import Path
import subprocess
import tarfile
import tempfile
import time
import zipfile

import disk_layout
from fixtures import samples
from image.volumes import acl_value
from tests.accounts.check_runas_administrator import command, wait_file
from tests.applications.check_file_manager import close_welcome, launch_terminal
from tests.boot.check_installer import layout
from tests.desktop.check_launcher import replace_partition
from tests.desktop.check_launcher_helper import launcher
from tests.desktop.check_locking import boot

base = Path("build/archive-spike").resolve()
out = Path(tempfile.mkdtemp(dir=base))
print(out, flush=True)
disk = out / "live.img"
subprocess.run(["cp", "--reflink=auto", "build/gultall-system.img", disk], check=True)
_, system, _ = layout(disk).parts
root = disk_layout.extract_partition(disk, system, out / "root.img")
with zipfile.ZipFile(out / "ok.zip", "w") as z:
    z.writestr("first", b"stored-data")
    z.writestr("dir/second", b"abcd" * 20000, zipfile.ZIP_DEFLATED)
(out / "bad.zip").write_bytes((out / "ok.zip").read_bytes().replace(b"stored-data", b"broken-data"))
with tarfile.open(out / "ok.tgz", "w:gz") as tar:
    info = tarfile.TarInfo("dir/second")
    info.size = 80000
    tar.addfile(info, io.BytesIO(b"abcd" * 20000))

commands = []
for src in [base / "probe.elf", out / "ok.zip", out / "bad.zip", out / "ok.tgz", *samples(base, out)]:
    executable = src.suffix == ".elf"
    acl = out / f"{src.name}.acl"
    acl.write_bytes(acl_value(False, 0o755 if executable else 0o644))
    commands += [f'write "{src}" /{src.name}', f'ea_set -f {acl} /{src.name} trusted.gultall.acl']
result = subprocess.run(["debugfs", "-w", "-f", "-", root], text=True, capture_output=True,
                        input="\n".join(commands) + "\n", check=True)
if len(result.stderr.splitlines()) > 1:
    raise RuntimeError(result.stderr)
replace_partition(disk, system, root)
with boot(disk, out, "run", "tcg") as guest:
    guest.wait("init: desktop ready", timeout=90)
    screen = launcher(guest)
    close_welcome(guest, screen, "welcome")
    launch_terminal(screen)
    command(guest, "/probe.elf > ~/results && write ~/archive-ok yes")
    try:
        wait_file(guest, disk, out, "/home/user/archive-ok", b"yes", timeout=35)
    finally:
        snap = out / "witness.img"
        if snap.exists():
            subprocess.run(["debugfs", "-R", "cat /home/user/results", snap], check=True)
        command(guest, "cat ~/results")
        time.sleep(1)
        print(guest.capture("result", display=1))
