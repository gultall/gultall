"""Coordinate kernel, loader, userspace and disk builds."""
import os
from build.common import BUILD, FIXTURE_IMAGE, SYSTEM_IMAGE, build_jobs, call
from build.libraries import PAYLOAD_INVENTORY
from build.profiles import Profile
from build.userspace import build_payloads
from build_cache import build_lock
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from image.boot import boot_config, prepare_version
from image.volumes import build_esp, build_fixture_image, build_system_image
from uuid import uuid4


def build(qualification=False, diagnostics=False, device_only=False, keyboard_only=False, line_only=False,
          process_only=False, ipc_only=False, seat_only=False, vm_only=False, firmware_desktop=False, trackpad_diagnostics=False,
          system=False, system_output=None, split_data=None, profile=None):
    if profile is None:
        profile = Profile.SYSTEM if system else Profile.FIXTURE
    with build_lock(BUILD):
        return build_image(qualification, diagnostics, device_only, keyboard_only, line_only,
                           process_only, ipc_only, seat_only, vm_only, firmware_desktop,
                           trackpad_diagnostics, system, system_output, split_data, profile)


def build_image(qualification, diagnostics, device_only, keyboard_only, line_only,
                process_only, ipc_only, seat_only, vm_only, firmware_desktop, trackpad_diagnostics,
                system, system_output, split_data, profile):
    prepare_version()
    args = ["cargo", "build", "--release", "--target", "x86_64-unknown-none", "-p", "gultall-kernel"]
    if not qualification and os.environ.get("GULTALL_SERVICE_TESTS") == "1":
        args += ["--features", "init-tests"]
    if os.environ.get("GULTALL_EXT4_TESTS") == "1":
        args += ["--features", "ext4-tests"]
    if os.environ.get("GULTALL_REPAIR_TESTS") == "1":
        args += ["--features", "storage-fixture"]
    if os.environ.get("GULTALL_AUTHORITY_INSTALL_REVIEW_TEST") == "close-race":
        args += ["--features", "install-close-test"]
    if os.environ.get("GULTALL_EXECUTABLE_PAGING_TESTS") == "1":
        args += ["--features", "paging-tests"]
    if os.environ.get("GULTALL_FILE_MAPPING_TESTS") == "1":
        args += ["--features", "mapping-tests"]
    if os.environ.get("GULTALL_ACL_TESTS") == "1":
        args += ["--features", "acl-tests"]
    if os.environ.get("GULTALL_RESOURCE_MONITOR_REPORT_TESTS") == "1":
        args += ["--features", "report-tests"]
    if any(os.environ.get(flag) == "1"
           for flag in ("GULTALL_ADMIN_BROKER_TESTS", "GULTALL_ADMIN_RUNAS_NATIVE_TESTS")):
        args += ["--features", "broker-tests"]
    if os.environ.get("GULTALL_SESSION_POWER_TESTS") == "1":
        args += ["--features", "session-power-tests"]
    if os.environ.get("GULTALL_SESSION_KEYBOARD_TESTS") == "1":
        args += ["--features", "session-keyboard-tests"]
    if os.environ.get("GULTALL_BLOCK_TESTS") == "1":
        args += ["--features", "block-tests"]
    if any(os.environ.get(flag) == "1"
           for flag in ("GULTALL_CONSOLE_TESTS", "GULTALL_AUTHORITY_PROTECTED_OOM_TEST")):
        args += ["--features", "console-tests"]
    if os.environ.get("GULTALL_GRAPHICS_TESTS") == "1":
        args += ["--features", "legacy-graphics-diagnostics"]
    if (os.environ.get("GULTALL_COMPOSITOR_TESTS") == "1"
            or os.environ.get("GULTALL_PAINT_FAULT") == "interrupt"
            or os.environ.get("GULTALL_SURFACE_RENDER_PIN") == "1"
            or os.environ.get("GULTALL_SURFACE_SESSION_PIN") == "1"
            or os.environ.get("GULTALL_SURFACE_REVOKE_PROBE") == "1"):
        args += ["--features", "graphics-tests"]
    if os.environ.get("GULTALL_LED_TESTS") == "1":
        args += ["--features", "input-led-tests"]
    if os.environ.get("GULTALL_TRACKPOINT_TESTS") == "1":
        args += ["--features", "trackpoint-tests"]
    if os.environ.get("GULTALL_PERF_KERNEL_BENCH") == "1":
        args += ["--features", "kernel-bench"]
    elif os.environ.get("GULTALL_PERF_PROFILE") == "1":
        args += ["--features", "performance-profile"]
    if os.environ.get("GULTALL_IMAGE_PAGES_VM_PROFILE") == "1":
        args += ["--features", "vm-profile"]
    if os.environ.get("GULTALL_IMAGE_PAGES_TESTS") == "1":
        args += ["--features", "image-tests"]
    if os.environ.get("GULTALL_TRACKPAD_HANDOFF_TRACE") == "1":
        args += ["--features", "trackpad-handoff-trace"]
    if os.environ.get("GULTALL_PLATFORM_HANDOFF_PROBE") == "1":
        args += ["--features", "handoff-probe"]
    if os.environ.get("GULTALL_PLATFORM_VTD_TESTS") == "1":
        args += ["--features", "vtd-tests"]
    if os.environ.get("GULTALL_PLATFORM_S5_TESTS") == "1":
        args += ["--features", "acpi-s5-tests"]
    if os.environ.get("GULTALL_POWER_PANEL_TESTS") == "1":
        args += ["--features", "panel-tests"]
    if os.environ.get("GULTALL_BATTERY_LIFE_ATTRIBUTION") == "1":
        args += ["--features", "power-attribution"]
    if os.environ.get("GULTALL_BATTERY_LIFE_IO_TRACE") == "1":
        args += ["--features", "idle-io-trace"]
    if os.environ.get("GULTALL_USB_HUB_INTERRUPT_TESTS") == "1":
        args += ["--features", "usb-interrupt-tests"]
    if not qualification and os.environ.get("GULTALL_STORAGE_NVME_TESTS") == "1":
        args += ["--features", "nvme-tests"]
    if not system:
        args += ["--features", "disk-fixtures"]
    if qualification:
        args += ["--features", "vm-tests-only" if vm_only else "seat-tests-only" if seat_only else "ipc-tests-only" if ipc_only else "process-tests-only" if process_only else "line-tests-only" if line_only else "keyboard-tests-only" if keyboard_only else "device-tests-only" if device_only else "qualification"]
    jobs = build_jobs()
    kernel_jobs = max(1, jobs // 2)
    acpi_jobs = max(1, kernel_jobs // 2)
    # The ACPICA script already occupies one Cargo job. Reserve its extra
    # workers separately so independent Rust code generation can also run.
    cargo_jobs = kernel_jobs - acpi_jobs + 1
    kernel_env = {**os.environ, "GULTALL_ACPI_JOBS": str(acpi_jobs)}
    kernel = partial(call, [*args, "--jobs", str(cargo_jobs)], env=kernel_env)
    if jobs == 1:
        system_files = build_payloads(qualification, system, 1, profile=profile)
        kernel()
    else:
        with ThreadPoolExecutor(max_workers=1) as pool:
            compiling = pool.submit(kernel)
            system_files = build_payloads(qualification, system, jobs - kernel_jobs, compiling, profile=profile)
            compiling.result()
    image = BUILD / "gultall-system-esp.img"
    config = BUILD / "boot-entries.txt"
    volumes = (uuid4(), uuid4(), uuid4(), "00:08.0" if split_data else "same")
    config.write_text(boot_config(diagnostics, firmware_desktop, trackpad_diagnostics, volumes,
                                  fixture=not system))
    # Keep full debug information on the host. The loader stages the ELF
    # before copying its loadable segments into their owned backing.
    boot_kernel = BUILD / "gultall.boot.elf"
    call(["llvm-objcopy", "--strip-debug", "target/x86_64-unknown-none/release/gultall", boot_kernel])
    build_esp(image, config, boot_kernel, 64)
    if system:
        return build_system_image(image, system_files, system_output or SYSTEM_IMAGE,
                                  volumes, split_data, boot_kernel=boot_kernel,
                                  executables=frozenset(PAYLOAD_INVENTORY.values()))
    return build_fixture_image(image, system_files, BUILD / FIXTURE_IMAGE, volumes,
                               frozenset(PAYLOAD_INVENTORY.values()))
