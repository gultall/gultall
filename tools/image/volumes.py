"""Create, populate and update EFI, system and data volumes."""
import boot_configuration
import disk_layout
import hashlib
import json
import os
import re
import secrets
import shutil
import stat
import subprocess
import tarfile
import tempfile
from build.common import BUILD, call
from build.programs import INSTALLER_FILES
from pathlib import Path
from uuid import uuid4


def build_esp(image, config, kernel, mib):
    with image.open("wb") as stream:
        stream.truncate(mib << 20)
    call(["mformat", "-i", image, "-F", "::"])
    call(["mmd", "-i", image, "::/EFI", "::/EFI/BOOT"])
    call(["cargo", "build", "--release", "--target", "x86_64-unknown-uefi", "-p", "gultall-loader"])
    loader = "target/x86_64-unknown-uefi/release/gultall-loader.efi"
    call(["mcopy", "-i", image, loader, "::/EFI/BOOT/BOOTX64.EFI"])
    call(["mcopy", "-i", image, "vendor/acpica/LICENSE.BSD-3-Clause", "::/ACPICA.TXT"])
    if config.suffix == ".jsonc":
        call(["mcopy", "-i", image, config, boot_configuration.FILE])
    else:
        boot_configuration.store(image, boot_configuration.from_text(config.read_text(), diagnostics=True))
    call(["mcopy", "-i", image, kernel, "::/gultall"])


def acl_value(directory, mode, owner=bytes(16)):
    """Encode a system image ACL with the native M33 built-in defaults."""
    def rights(bits):
        return ((bits & 4) >> 2) | (bits & 2) | ((bits & 1) << 2)

    owner_rights = rights(mode >> 6) | 8
    world = rights(mode)
    world_rights = world | (8 if world else 0)
    access = bytes((owner_rights, world_rights, 0, 0))
    defaults = bytes((11, 9, 0, 0, 15, 9, 0, 0)) if directory else b""
    return bytes((1, int(directory), 0, 0)) + owner + access + defaults


def populate_system_acls(tree, output):
    work = tree.parent
    commands = []
    templates = {}
    for path in (tree, *sorted(tree.rglob("*"))):
        mode = path.lstat().st_mode
        directory = stat.S_ISDIR(mode)
        perms = 0o755 if stat.S_ISLNK(mode) else stat.S_IMODE(mode)
        guest_path = "/" + path.relative_to(tree).as_posix() if path != tree else "/"
        if any(ord(ch) in (10, 34, 92) for ch in guest_path):
            raise ValueError(f"unsupported ACL image path {guest_path!r}")
        key = (directory, perms)
        if key not in templates:
            value = work / f"system-acl-{int(directory)}-{perms:03o}"
            value.write_bytes(acl_value(directory, perms))
            templates[key] = value.name
        # mke2fs -d turns all-zero pages into holes. Reserve their blocks
        # so ext4 can demand-page large executables instead of eagerly
        # staging a private copy on every spawn (accept_executable_locked).
        if stat.S_ISREG(mode) and perms & 0o111 and path.stat().st_size:
            last = (path.stat().st_size - 1) // 4096
            commands.append(f'fallocate "{guest_path}" 0 {last}')
        commands.append(f'ea_set -f {templates[key]} "{guest_path}" trusted.gultall.acl')
    script = work / "system-acls.debugfs"
    script.write_text("\n".join(commands) + "\n")
    result = subprocess.run(["debugfs", "-w", "-f", script, output], cwd=work,
                            check=True, capture_output=True)
    if len(result.stderr.splitlines()) != 1:
        raise ValueError(result.stderr.decode(errors="replace"))


def build_ext4(tree, output, mib):
    with output.open("wb") as stream:
        stream.truncate(mib * 1024 * 1024)
    features = "none,filetype,extent,sparse_super,large_file,extra_isize,metadata_csum,has_journal,ext_attr"
    call(["mke2fs", "-q", "-F", "-t", "ext4", "-b", 4096, "-I", 256,
          "-O", features, "-E", "lazy_itable_init=0,no_copy_xattrs", "-d", tree, output])
    populate_system_acls(tree, output)
    commands = tree.parent / "journal.conf"
    commands.write_text("journal_open -c -v 3\njournal_close\n")
    call(["debugfs", "-w", "-f", commands, output])
    call(["e2fsck", "-fn", output])


def release_archive(tree, output):
    """Pack parent-first entries using the installer's restricted USTAR profile."""
    with tarfile.open(output, "w", format=tarfile.USTAR_FORMAT) as archive:
        for path in sorted(tree.rglob("*")):
            name = path.relative_to(tree).as_posix()
            entry = archive.gettarinfo(str(path), name)
            if not (entry.isdir() or entry.isreg() or entry.issym()):
                raise ValueError(f"unsupported release archive entry: {name}")
            entry.uid = entry.gid = entry.mtime = 0
            entry.uname = entry.gname = ""
            if entry.isreg():
                with path.open("rb") as contents:
                    archive.addfile(entry, contents)
            else:
                archive.addfile(entry)


def live_account(data, partition, work):
    # The image ships a public credential. Build the verifier with the pinned
    # implementation and the same database encoder used by Bitblast.
    source = BUILD / "phc-winner-argon2-20190702"
    modules = ("argon2", "core", "encoding", "ref", "blake2/blake2b")
    objects = []
    for module in modules:
        stem = Path(module).name
        object_file = work / f"live_{stem}.o"
        call(["clang", "-c", "-O2", "-fPIC", "-DARGON2_NO_THREADS", "-I", source / "include",
              source / "src" / f"{module}.c", "-o", object_file])
        objects.append(object_file)
    helper = work / "live_accounts"
    call(["rustc", "--edition=2024", "-O", "tools/live_accounts.rs", "-o", helper,
          *[arg for obj in objects for arg in ("-C", f"link-arg={obj}")]])

    def ext4(command, write=False):
        result = subprocess.run(["debugfs", *(["-w"] if write else []), "-R", command, data],
                                cwd=work, check=True, capture_output=True)
        if len(result.stderr.splitlines()) != 1:
            raise ValueError(result.stderr.decode(errors="replace"))
        return result.stdout

    def bind_home(name, uid, identity):
        path = f"/home/{name}"
        ext4(f"set_inode_field {path} uid {uid}", write=True)
        ext4(f"set_inode_field {path} mode 040700", write=True)
        home = ext4(f"stat {path}").decode()
        match = re.search(r"Inode:\s*(\d+)\s+Type: directory\s+Mode:\s*0700", home)
        generation = re.search(r"Generation:\s*(\d+)", home)
        if not match or not generation or not re.search(rf"User:\s*{uid}\b", home):
            raise ValueError(f"invalid live home metadata for {name}")
        (work / "live_home.acl").write_bytes(acl_value(True, 0o700, identity.bytes))
        ext4(f"ea_set -f live_home.acl {path} trusted.gultall.acl", write=True)
        return match[1], generation[1]

    admin_uuid, user_uuid = uuid4(), uuid4()
    assert admin_uuid != user_uuid
    for field in ("uid", "gid"):
        ext4(f"set_inode_field /state {field} 0", write=True)
    user_home = bind_home("user", 1000, user_uuid)
    ext4("ea_set -f live_home.acl /home/user/etc trusted.gultall.acl", write=True)
    ext4("mkdir /home/Administrator", write=True)
    admin_home = bind_home("Administrator", 1, admin_uuid)
    database = subprocess.check_output([helper, partition.bytes_le.hex(), *user_home,
                                        secrets.token_hex(16), admin_uuid.hex, user_uuid.hex,
                                        *admin_home])
    (work / "live_accounts.bin").write_bytes(database)
    policy = json.dumps({"version": 1, "rules": [{
        "identity": str(user_uuid), "target": str(admin_uuid), "action": "*",
        "require_direct_login": True, "authentication": "timeout", "timeout_seconds": 300,
    }]}, separators=(",", ":")).encode()
    (work / "live_runas.jsonc").write_bytes(policy)
    (work / "live_state.acl").write_bytes(acl_value(False, 0o600))
    for source, name, contents in (("live_accounts.bin", "accounts", database),
                                   ("live_runas.jsonc", "runas.jsonc", policy)):
        path = f"/state/{name}"
        ext4(f"write {source} {path}", write=True)
        ext4(f"set_inode_field {path} mode 0100600", write=True)
        ext4(f"ea_set -f live_state.acl {path} trusted.gultall.acl", write=True)
        if ext4(f"cat {path}") != contents:
            raise ValueError(f"live state readback mismatch for {name}")
    # Fund the protected launch ring on fresh live media. A sparse file or
    # unwritten extents would still require the first command to journal
    # 8 MiB of zeros. Keep installation archives and existing data untouched.
    audit = "/log/runas/launches"
    size = 8 * 1024 * 1024
    blocks = size // 4096
    ext4("mkdir /log/runas", write=True)
    ext4(f"write /dev/null {audit}", write=True)
    ext4(f"set_inode_field {audit} mode 0100600", write=True)
    ext4(f"ea_set -f live_state.acl {audit} trusted.gultall.acl", write=True)
    commands = work / "fund-launches.cmd"
    commands.write_text("".join(f"bmap -a {audit} {i}\n" for i in range(blocks))
                        + f"set_inode_field {audit} size {size}\n")
    result = subprocess.run(["debugfs", "-w", "-f", commands, data],
                            check=True, capture_output=True)
    if (len(result.stderr.splitlines()) != 1
            or len(ext4(f"blocks {audit}").split()) < blocks
            or ext4(f"cat {audit}") != bytes(size)):
        raise ValueError("could not allocate the empty live launch audit ring")
    call(["e2fsck", "-fn", data])


def set_directory_modes(tree, overrides=None, default=0o755):
    """Set explicit directory modes independent of the host umask."""
    overrides = overrides or {}
    for path in (tree, *sorted(tree.rglob("*"))):
        if path.is_symlink() or not path.is_dir():
            continue
        rel = "" if path == tree else path.relative_to(tree).as_posix()
        path.chmod(overrides.get(rel, default))


def stage_file(tree, path, source, executables):
    target = tree / path.removeprefix("/")
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
    target.chmod(0o755 if path in executables else 0o644)


def stage_system_tree(tree, files, executables, *, fixture=False):
    directories = ["bin", "dev", "sys", "tmp", "etc/init/services",
                   "usr/fonts", "usr/man", "usr/images", "usr/launcher"]
    directories += ["mount", "tests"] if fixture else ["data", "mnt/host"]
    for directory in directories:
        (tree / directory).mkdir(parents=True, exist_ok=True)
    if not fixture:
        (tree / "home").symlink_to("/data/home")
        (tree / "usr/local").symlink_to("/data/local")
    for path, source in files.items():
        if path not in INSTALLER_FILES:
            stage_file(tree, path, source, executables)
    if not fixture and "/bin/clang" in files:
        (tree / "bin/clang++").symlink_to("clang")
    if "/bin/unmount" in files:
        (tree / "bin/umount").symlink_to("/bin/unmount")
    set_directory_modes(tree)


def build_fixture_image(esp, files, output, volumes, executables):
    """Assemble a disposable GPT boot disk with an ext4 fixture root."""
    with tempfile.TemporaryDirectory(dir=BUILD) as work:
        work = Path(work)
        tree, native = work / "root", work / "system.ext4"
        stage_system_tree(tree, files, executables, fixture=True)
        # The fixture includes the desktop assets in addition to test payloads.
        build_ext4(tree, native, 192)
        disk, root, _, _ = volumes
        return disk_layout.create_image(output, disk, [
            (disk_layout.ESP, uuid4(), "Gultall EFI", esp),
            (disk_layout.LINUX, root, "Gultall fixture", native),
        ])


def build_system_image(esp, files, output, volumes, split_data=None, *, boot_kernel, executables):
    with tempfile.TemporaryDirectory(dir=BUILD) as work:
        work = Path(work)
        tree = work / "root"
        stage_system_tree(tree, files, executables)
        data_tree = work / "data"
        home = "home/user" if "/bin/greeter" in files else "home/root"
        for directory in (home + "/etc", "local/bin", "local/launcher", "etc/init/services", "etc/init/targets",
                          "state", "cache", "log", "lost+found", "shared"):
            (data_tree / directory).mkdir(parents=True, exist_ok=True)
        (data_tree / ".trash").mkdir(mode=0o700)
        set_directory_modes(data_tree, {
            home: 0o700,
            home + "/etc": 0o700,
            "lost+found": 0o700,
            "state": 0o700,
            "shared": 0o777,
            ".trash": 0o1777,
        })
        data = work / "data.ext4"
        # Initial image capacity is independent of kernel resource limits.
        build_ext4(data_tree, data, 64)
        if "/bin/greeter" in files:
            live_account(data, volumes[2], work)

        # The native formatter creates .trash before either archive is extracted.
        release_archive(tree, work / "gultall.install")
        (tree / ".trash").mkdir(mode=0o700)
        if "/bin/greeter" in files:
            pairing = tree / "etc/live-runas-data"
            pairing.write_bytes(volumes[2].bytes_le)
            pairing.chmod(0o600)
        live_only = INSTALLER_FILES & files.keys()
        for path in live_only:
            stage_file(tree, path, files[path], executables)
        artifacts = tree / "usr/lib/bitblast"
        artifacts.mkdir(parents=True)
        shutil.move(work / "gultall.install", tree / "gultall.install")
        shutil.rmtree(data_tree / home)
        (data_tree / ".trash").rmdir()
        release_archive(data_tree, artifacts / "data.tar")
        template = work / "gultall.jsonc"
        # The guest replaces the allocated configuration sectors and both FAT
        # boot records' hidden-sector fields. The FAT and directories are fixed.
        template.write_bytes(b"// Gultall installer configuration slot\n".ljust(2048, b" "))
        # FAT32 needs at least 65,525 clusters. With 512-byte clusters the
        # 36 MiB baseline leaves room for both FATs and normal boot metadata.
        # Larger kernels can grow the image without changing the ESP profile.
        esp_mib = max(36, (boot_kernel.stat().st_size + (3 << 20) - 1) // (1 << 20))
        build_esp(artifacts / "esp.img", template, boot_kernel, esp_mib)
        release = [tree / "gultall.install", artifacts / "data.tar", artifacts / "esp.img"]
        manifest_path = artifacts / "SHA256SUMS"
        with manifest_path.open("w", encoding="ascii") as manifest:
            for path in release:
                with path.open("rb") as source:
                    digest = hashlib.file_digest(source, "sha256").hexdigest()
                manifest.write(f"{digest}  /{path.relative_to(tree).as_posix()}\n")
        for path in (*release, manifest_path):
            path.chmod(0o644)
        set_directory_modes(tree, {".trash": 0o1777})
        root = work / "system.ext4"
        # The live system contains the unpacked tree as well as its installer
        # archive. Size against the final staged files, including block rounding.
        block = 4096
        staged_bytes = sum(
            (path.stat().st_size + block - 1) // block * block
            for path in tree.rglob("*") if not path.is_symlink() and path.is_file()
        )
        increment = 16 << 20
        # Leave room for directory/inode metadata, reserved blocks and the journal.
        required = staged_bytes + staged_bytes // 10 + increment
        live_mib = 16 * ((required + increment - 1) // increment)
        build_ext4(tree, root, live_mib)

        disk, root_id, data_id, _ = volumes
        partitions = [(disk_layout.ESP, uuid4(), "Gultall EFI", esp),
                      (disk_layout.LINUX, root_id, "Gultall system", root)]
        data_partition = (disk_layout.LINUX, data_id, "Gultall data", data)
        if split_data:
            disk_layout.create_image(split_data, uuid4(), [data_partition], exclusive=True)
        else:
            partitions.append(data_partition)
        return disk_layout.create_image(output, disk, partitions)


def replace_system(image, replacement):
    """Replace the EFI and system spans of an offline regular image atomically."""
    if image.is_symlink() or not image.is_file() or not replacement.is_file():
        raise ValueError("system replacement requires two regular, offline images")
    if image.samefile(replacement):
        raise ValueError("replacement must differ from the installed image")

    options = ("system-disk", "system-gpt-id", "system-partuuid", "data-disk", "data-partuuid")

    def read_config(path, esp):
        location = f"{path}@@{esp.first * disk_layout.SECTOR}"
        raw = boot_configuration.native(location)
        native = json.loads(raw.stdout) if raw.returncode == 0 else None
        contents = ("\n".join(entry["options"] for entry in native["entries"])
                    if native is not None else boot_configuration.read_text(location))
        selectors = {}
        for key in options:
            found = set(re.findall(rf"(?m)\b{key}=([^\s]+)", contents))
            if len(found) != 1:
                raise ValueError(f"missing or inconsistent boot selector {key}")
            selectors[key] = found.pop()
        data_ids = set(re.findall(r"(?<!\S)data-gpt-id=(\S+)", contents))
        if len(data_ids) > 1 or (not data_ids and selectors["data-disk"] in ("gpt", "nvme", "virtio")):
            raise ValueError("missing or inconsistent boot selector data-gpt-id")
        if data_ids:
            selectors["data-gpt-id"] = data_ids.pop()
        return native, contents, selectors

    with tempfile.TemporaryDirectory(dir=image.parent) as work:
        work = Path(work)
        config = work / "boot-entries.txt"
        staged = work / "system.img"
        shutil.copyfile(image, staged)
        with staged.open("rb") as current, replacement.open("rb") as incoming:
            current_layout = disk_layout.read_layout(current)
            installed = disk_layout.system_partitions(current_layout)
            incoming_layout = disk_layout.read_layout(incoming)
            updated = disk_layout.system_partitions(incoming_layout)
            if any(old.blocks != new.blocks for old, new in zip(installed, updated, strict=True)):
                raise ValueError("replacement boot partition capacities differ")
            _, _, previous = read_config(staged, installed[0])
            native, contents, _ = read_config(replacement, updated[0])
            if (previous["system-gpt-id"] != str(current_layout.identity) or
                    previous["system-partuuid"] != str(installed[1].identity)):
                raise ValueError("installed boot selectors do not name this system")
            def replace_selectors(text):
                for key in options:
                    value = previous[key]
                    text = re.sub(rf"(?m)\b{key}=[^\s]+", lambda _: f"{key}={value}", text)
                text = re.sub(r"(?<!\S)data-gpt-id=\S+[ \t]*", "", text)
                if "data-gpt-id" in previous:
                    text = re.sub(r"(?<!\S)data-partuuid=\S+",
                                  lambda match: f'{match[0]} data-gpt-id={previous["data-gpt-id"]}',
                                  text)
                return text
            if native is None:
                config.write_text(replace_selectors(contents))
            else:
                for entry in native["entries"]:
                    entry["options"] = replace_selectors(entry["options"])
            with staged.open("r+b") as output:
                for old, new in zip(installed, updated, strict=True):
                    output.seek(old.first * disk_layout.SECTOR)
                    incoming.seek(new.first * disk_layout.SECTOR)
                    remaining = old.blocks * disk_layout.SECTOR
                    while remaining:
                        chunk = incoming.read(min(remaining, 1024 * 1024))
                        if not chunk:
                            raise OSError("short replacement partition read")
                        output.write(chunk)
                        remaining -= len(chunk)
                if installed[0].first != updated[0].first:
                    raise ValueError("replacement EFI partition offset differs")
        esp_offset = installed[0].first * disk_layout.SECTOR
        if native is None:
            boot_configuration.store_text(f"{staged}@@{esp_offset}", config)
        else:
            boot_configuration.store(f"{staged}@@{esp_offset}", native)
        shutil.copymode(image, staged)
        with staged.open("rb") as complete:
            os.fsync(complete.fileno())
        os.replace(staged, image)
        directory = os.open(image.parent, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory)
        finally:
            os.close(directory)


def esp_volume(image):
    """Return an mtools image argument addressing a GPT disk's EFI partition."""
    with image.open("rb") as stream:
        efi = disk_layout.read_layout(stream).parts[0]
    if efi.kind != disk_layout.ESP:
        raise ValueError("expected the EFI partition at the start of the image")
    return f"{image}@@{efi.first * disk_layout.SECTOR}"
