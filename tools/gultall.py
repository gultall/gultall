#!/usr/bin/env python3
"""Command-line interface and shared API for the host tools."""
import argparse
import hashlib
import json
import os
import subprocess
from build.common import (
    BUILD, FIRMWARE, FIXTURE_IMAGE, FIXTURE_PORT, LEGACY_DESKTOP_FIXTURES, ROOT, SYSTEM_IMAGE,
    build_jobs, call, native_jobs,
)
from build.kernel import build
from build.profiles import Profile
from build.libraries import (
    PIC_C_FLAGS, UI_SONAME, build_mlibc, build_posix, c_payload, payload_tool, posix_probes,
    prepare_image_decoder,
)
from build.programs import COMMANDS, C_FLAGS, HOSTED_TOOLS, MAN_ALLOCATION_CASES
from build.userspace import payloads
from build_cache import build_lock
from emulator.qemu import command, interactive_display, memory_size
from emulator.validation import (
    ATTACH_DEMO, ATTACH_REQUIRED, COMMIT_DEMO, COMMIT_PRESSURE, DEMAND_REQUIRED,
    DEVICE_REQUIRED, EXECUTABLE_REQUIRED, FILESYSTEM_DEMO, FILESYSTEM_REQUIRED, IPC_DEMO,
    IPC_STORAGE_CONCURRENCY, MUTEX_DEMO, REQUIRED, SEMAPHORE_DEMO, SHARED_SYNC_DEMO,
    SHARED_SYNC_REQUIRED, SHARED_SYNC_SMP_REQUIRED, THREAD_REQUIRED, VFS_REQUIRED,
    QUALIFICATION_DIR, host_tool_versions, qualify_case, validate_attachments_guest, validate_commit_demo,
    validate_commit_guest, validate_demand_demo, validate_demand_guest, validate_device_guest,
    validate_executable_guest, validate_filesystem_guest, validate_guest, validate_ipc_guest,
    validate_ipc_storage_guest, validate_semaphores_guest, validate_shared_sync_guest,
    validate_threads_guest, validate_vfs_guest, validate_vm_guest,
)
from image.boot import (
    boot_config, host_share_tag, kernel_release, set_limine_timeout, version_label,
)
from image.contents import wallpaper_files
from image.volumes import (
    acl_value, build_ext4, esp_volume, release_archive, replace_system, set_directory_modes,
    stage_system_tree,
)
from pathlib import Path


def main():
    os.chdir(ROOT)
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["build", "run", "qualify", "payloads", "replace-system", "mlibc"])
    parser.add_argument("--cpus", type=int, choices=range(1, 257), metavar="N", default=4)
    parser.add_argument("--ram", type=memory_size)
    parser.add_argument("--debug", action="store_true")
    parser.add_argument("--graphics", action="store_true", help="run the two-head virtio graphics profile")
    parser.add_argument("--display", choices=["auto", "gtk", "sdl"], default="auto",
                        help="interactive QEMU frontend (run only)")
    parser.add_argument("--ext4-image", type=Path, help="attach a read-only ext4 disk at 00:07.0 (run only)")
    net = parser.add_mutually_exclusive_group()
    net.add_argument("--network", choices=["user", "none"], help="virtio-net user mode or no NIC (run only)")
    net.add_argument("--network-dgram", nargs=2, type=Path, metavar=("GUEST", "PEER"),
                     help="attach virtio-net to a Unix datagram peer (run only)")
    media = parser.add_mutually_exclusive_group()
    media.add_argument("--profile", choices=list(Profile), type=Profile,
                       help="select a system, test or fixture disk")
    media.add_argument("--system", action="store_true", help="select the production GPT image (default)")
    media.add_argument("--fixture", action="store_true", help="build or run the disposable qualification GPT image")
    parser.add_argument("--split-data", type=Path,
                        help="build or attach the configured separate GPT data disk with --system")
    parser.add_argument("--host-share-socket", type=Path,
                        help="connect to an explicitly configured virtiofsd socket (run --system only)")
    profile = parser.add_mutually_exclusive_group()
    profile.add_argument("--firmware-desktop", action="store_true",
                         help="use the firmware framebuffer for the desktop (build only)")
    profile.add_argument("--trackpad-diagnostics", action="store_true",
                         help="keep ELAN probe diagnostics visible in text mode (build only)")
    parser.add_argument("--qualification", action="store_true")
    parser.add_argument("--single", action="store_true", help="qualify only --cpus/--ram")
    parser.add_argument("--system-image", type=Path, help="alternate production disk image")
    parser.add_argument("--replacement", type=Path, help="boot image for replace-system")
    args = parser.parse_args()
    network = tuple(args.network_dgram) if args.network_dgram else args.network
    if network is not None and args.action != "run":
        parser.error("network options require run")
    if args.network_dgram:
        guest, peer = args.network_dgram
        if guest.exists() or guest.is_symlink() or not peer.is_socket():
            parser.error("--network-dgram requires an unused guest path and a bound peer socket")
    if args.profile is not None and args.action not in {"build", "run"}:
        parser.error("--profile requires build or run")
    selected = args.profile or (Profile.FIXTURE if args.fixture else Profile.SYSTEM)
    args.fixture = selected == Profile.FIXTURE
    if args.action == "replace-system":
        if args.system_image is None or args.replacement is None:
            parser.error("replace-system requires --system-image and --replacement")
        replace_system(args.system_image, args.replacement)
        return
    if args.replacement is not None:
        parser.error("--replacement requires replace-system")
    if args.fixture and args.action not in {"build", "run"}:
        parser.error("--fixture requires build or run")
    args.system = args.action in {"build", "run"} and not args.fixture
    if args.system_image is not None and (not args.system or args.action not in {"build", "run"}):
        parser.error("--system-image requires build or run --system")
    if args.system and args.system_image is None:
        args.system_image = selected.disk
    if args.system and args.ext4_image is not None:
        parser.error("--ext4-image requires the fixture profile")
    if args.split_data is not None:
        if not args.system or args.action not in {"build", "run"}:
            parser.error("--split-data requires build or run --system")
        if args.action == "build":
            if args.split_data.exists():
                parser.error("--split-data build destination must be new to preserve existing data")
            if args.split_data.resolve() == (args.system_image or SYSTEM_IMAGE).resolve():
                parser.error("system and data image paths must be distinct")
        if args.action == "run" and not args.split_data.is_file():
            parser.error("--split-data must be a regular GPT image")
    if args.host_share_socket is not None:
        if args.action != "run" or not args.system:
            parser.error("--host-share-socket requires run --system")
        if not args.host_share_socket.is_socket():
            parser.error(f"host share socket does not exist: {args.host_share_socket}")
        if not host_share_tag():
            parser.error("host sharing requires a nonempty GULTALL_HOST_SHARE_TAG")
    if (args.firmware_desktop or args.trackpad_diagnostics) and args.action != "build":
        parser.error("boot profile options require build")
    if args.ext4_image is not None:
        if args.action != "run":
            parser.error("--ext4-image requires run")
        if not args.ext4_image.is_file():
            parser.error(f"ext4 image must be a regular file: {args.ext4_image}")
    if args.action == "run":
        args.ram = args.ram or "4G"
    else:
        if args.ram is not None and not args.ram.isdecimal():
            parser.error("qualification --ram is specified in MiB without a suffix")
        args.ram = int(args.ram or 128)
    if args.action == "mlibc":
        with build_lock(BUILD):
            print(build_mlibc(build_jobs()))
        return
    if args.action == "payloads":
        payloads(args.qualification)
        return
    if args.action == "run":
        image = args.system_image or (SYSTEM_IMAGE if args.system else BUILD / FIXTURE_IMAGE)
        if not image.is_file():
            parser.error(f"OS image missing: build {image} first")
        env = {**os.environ, "TMPDIR": str(BUILD)}
        graphics = args.graphics or args.system
        display = interactive_display(graphics, args.display, env)
        launch = command(args.cpus, args.ram, "stdio", args.debug, display=display,
                         keyboard=True, ps2=not graphics, graphics=graphics,
                         ext4_image=args.ext4_image, system_image=image if args.system else None,
                         host_share_socket=args.host_share_socket, data_image=args.split_data,
                         network=network)
        launch.remove("-no-reboot")
        call(launch, env=env)
        return
    build(args.action == "qualify", firmware_desktop=args.firmware_desktop,
          trackpad_diagnostics=args.trackpad_diagnostics, system=args.system,
          system_output=args.system_image, split_data=args.split_data, profile=selected if args.system else Profile.FIXTURE)
    if args.action == "qualify":
        cases = [(args.cpus, args.ram)] if args.single else [(c, r) for c in [1, 2, 4] for r in [128, 512, 2048]]
        source = {"source_commit": subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip(),
                  "source_tree": subprocess.check_output(["git", "rev-parse", "HEAD^{tree}"], text=True).strip(),
                  "source_dirty": bool(subprocess.check_output(["git", "status", "--porcelain"], text=True))}
        records = [qualify_case(c, r) for c, r in cases]
        manifest = {**source, "results": records, "qemu": subprocess.check_output(["qemu-system-x86_64", "--version"], text=True),
                    "rust": subprocess.check_output(["rustc", "--version"], text=True),
                    "host_affinity": sorted(os.sched_getaffinity(0)),
                    "host_tools": host_tool_versions(),
                    "python": subprocess.check_output(["python3", "--version"], text=True),
                    "sha256": {str(p.relative_to(ROOT)) if p.is_relative_to(ROOT) else str(p): hashlib.sha256(p.read_bytes()).hexdigest()
                               for p in [FIRMWARE, BUILD / FIXTURE_IMAGE, ROOT / "target/x86_64-unknown-none/release/gultall"]}}
        (QUALIFICATION_DIR / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")

if __name__ == "__main__":
    main()
