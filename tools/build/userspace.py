"""Build applications, services and guest test workloads."""
import command_metadata
import editor_oniguruma
import hosted_rust
import os
import shutil
from build.common import BUILD, ROOT, build_jobs, call
from build.libraries import (
    DESKTOP_PIC, DESKTOP_RUST, DYNAMIC_UI_APPS, PAYLOAD_INVENTORY, PIC_C_FLAGS, UI_APPS,
    build_mlibc, build_password_hash, build_posix, build_settings, build_text, build_ui,
    c_payload, dynamic_fixtures, image_decoder_object, launcher_png_objects, link_payload,
    mlibc_payload, payload_tool, posix_probes, prepare_awk, prepare_command, settings_extern,
    thumbnail_objects,
)
from build.profiles import Profile
from build.programs import (
    BOARD_GAMES, CARD_GAMES, COMMANDS, C_FLAGS, DESKTOP_APPS, HOSTED_TOOLS,
    MAN_ALLOCATION_CASES, MLIBC_PROBES, TOYBOX_APPLETS, rust_source,
)
from build_cache import PayloadBuild, build_lock, write_changed
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from image.boot import prepare_version
from image.contents import assemble
from pathlib import Path


def desktop_payload(stem, qualification, objects, link_objects=(), sysroot=None):
    dynamic = sysroot is not None and stem in DYNAMIC_UI_APPS and os.environ.get("GULTALL_STATIC_UI") != "1"
    c_flags = PIC_C_FLAGS if dynamic else C_FLAGS
    rust_flags = DESKTOP_PIC if dynamic else DESKTOP_RUST
    ui_archive = "libgultall_ui_client.rlib" if dynamic else "libgultall_ui.rlib"
    defines = prepare_command(stem, c_flags=c_flags)
    if stem == "editor":
        entry = BUILD / "editor_entry.o"
        payload_tool(c_flags + [f"-D{name}" for name in defines] +
             ["userspace/applications/editor/editor_entry.c", "-o", entry])
        parser = BUILD / "markdown_preview_parser.o"
        payload_tool(c_flags + ["userspace/libraries/markdown_preview/parser.c", "-o", parser])
        objects = (*objects, entry, parser,
                   *editor_oniguruma.build(BUILD, payload_tool, c_flags, sysroot / "include"))
    else:
        assert not defines
    source = stem
    if stem in {"surfacedemo", "tray_probe", "task_action_probe", "panel_probe", "stat_v6_probe"}:
        source = f"tests/probes/{stem}"
    elif stem in CARD_GAMES:
        source = "card_games"
    elif stem in BOARD_GAMES:
        source = "board_games"
    payload_tool(rust_flags + ["--crate-type=staticlib",
          *(["--cfg", stem] if stem in CARD_GAMES else []),
          *(["--cfg", f"{stem}_app"] if stem in BOARD_GAMES else []),
          *(["--extern", f"unicode_segmentation={BUILD / 'libunicode_segmentation.rlib'}"]
            if stem == "editor" else []),
          *(["--extern", f"gultall_text={BUILD / 'libgultall_text.rlib'}"] if objects else []),
          *(["--cfg", "m19a_test"] if stem == "surfacedemo" and objects
            and os.environ.get("GULTALL_FONTS_TESTS") == "1" else []),
          *(["--cfg", "m17_test"] if qualification else []),
          *(["--cfg", "desktop_shell_payload"] if stem == "desktop_shell" else []),
          *(["--cfg", "m37a_runas_audit_test"] if stem == "runasd"
            and os.environ.get("GULTALL_ADMIN_RUNAS_AUDIT_TESTS") == "1" else []),
          *(["--cfg", "m37a_runas_native_test"] if stem == "runasd"
            and os.environ.get("GULTALL_ADMIN_RUNAS_NATIVE_TESTS") == "1" else []),
          *(["--cfg", "m37a_runas_small_ring_test"] if stem == "runasd"
            and os.environ.get("GULTALL_ADMIN_RUNAS_SMALL_RING_TESTS") == "1" else []),
          *(["--cfg", "m32a_recovery_test"] if stem in {"compositor", "greeter"}
            and os.environ.get("GULTALL_SESSION_RECOVERY_TESTS") == "1" else []),
          *(["--cfg", "m34d_confinement_test"] if stem == "greeter"
            and os.environ.get("GULTALL_LOCKING_CONFINEMENT_TEST") == "1" else []),
          *(["--cfg", "m38c_stale_decision_test"] if stem == "bitblast"
            and os.environ.get("GULTALL_AUTHORITY_STALE_DECISION_TEST") == "1" else []),
          *(["--cfg", "m38c_install_review_test"] if stem == "bitblast"
            and os.environ.get("GULTALL_AUTHORITY_INSTALL_REVIEW_TEST") else []),
          *(["--cfg", "m38c_prompt_retry_test"] if stem == "greeter"
            and os.environ.get("GULTALL_AUTHORITY_PROMPT_RETRY_TESTS") == "1" else []),
          *(["--cfg", "m38c_lifecycle_test"] if stem in {"compositor", "crashd", "runasd"}
            and os.environ.get("GULTALL_AUTHORITY_LIFECYCLE_TESTS") == "1" else []),
          *(["--cfg", "m44b_panel_test"] if stem == "compositor"
            and os.environ.get("GULTALL_POWER_PANEL_TESTS") == "1" else []),
          *(["--cfg", "m38c_crash_replacement_test"] if stem == "crashd"
            and os.environ.get("GULTALL_AUTHORITY_CRASH_REPLACEMENT_TEST") == "1" else []),
          *(["--cfg", "m39d_paging_test"] if stem == "crashd"
            and os.environ.get("GULTALL_EXECUTABLE_PAGING_TESTS") == "1" else []),
          *(settings_extern() if objects or stem in {"crashd", "folder_action", "mountd"} else []),
          *(["--extern", f"gultall_ui={BUILD / ui_archive}"] if stem in UI_APPS else []),
          "--extern", f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}",
          rust_source(source), "-o", BUILD / f"{stem}.a"])
    if stem == "find_window":
        walker = BUILD / "find_window_walk.o"
        payload_tool(c_flags + ["-DGULTALL_FIND_WINDOW", "userspace/commands/find.c", "-o", walker])
        objects = (*objects, walker)
    if stem in {"open", "folder_action"}:
        link_objects = (*link_objects, BUILD / "command_error_text.o")
    link_payload(stem, rust=True, objects=(*objects, *link_objects),
                 ui_sysroot=sysroot / "lib" if dynamic else None)


def build_command(name, posix_archive, graphics_tests):
    if name == "pointerdemo" and not graphics_tests:
        return
    if name in {"whoami", "id"}:
        defines = ["GULTALL_WHOAMI"] if name == "whoami" else []
        c_payload(name, "commands/identity", defines)
        return
    if name in {"shutdown", "reboot"}:
        c_payload(name, "commands/local_power", ["GULTALL_LOCAL_REBOOT"] if name == "reboot" else [])
        return
    if name in {"automatic-login", "repair-sign-in"}:
        c_payload(name, "commands/sign_in_settings", ["GULTALL_REPAIR_SIGN_IN"] if name == "repair-sign-in" else [])
        return
    if name in {"passwd", "useradd", "userdel", "tag", "administrator"}:
        operation = {"passwd": 1, "useradd": 2, "userdel": 3, "tag": 4, "administrator": 11}[name]
        defines = [f'GULTALL_ACCOUNT_COMMAND="{name}"', f"GULTALL_ACCOUNT_OPERATION={operation}"]
        if name == "administrator" and os.environ.get("GULTALL_ADMIN_BROKER_TESTS") == "1":
            defines.append("GULTALL_ADMIN_BROKER_TEST")
        if name == "administrator" and os.environ.get("GULTALL_ADMIN_ACCOUNT_TESTS") == "1":
            defines.append("GULTALL_ADMIN_ACCOUNT_TEST")
        c_payload(name, "commands/account_admin", defines)
        return
    if name == "cowsay":
        render = BUILD / "cowsay_render.a"
        payload_tool(DESKTOP_RUST + ["--crate-type=staticlib", "--extern",
                             f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}",
                             "vendor/rust-cowsay/render.rs", "-o", render])
        c_payload(name, "commands/cowsay", objects=(render,))
        return
    if name == "pager":
        c_payload(name, "commands/pager", objects=(BUILD / "manual_output.o", BUILD / "manual_pager.o"))
        return
    if name in TOYBOX_APPLETS:
        source, defines = TOYBOX_APPLETS[name]
        c_payload(name, "../vendor/toybox/" + source, defines, objects=(posix_archive,))
        return
    defines = ["GULTALL_GRAPHICS_TESTS"] if graphics_tests and name == "pointerdemo" else []
    if name in ("runas", "remount-root") and os.environ.get("GULTALL_ADMIN_RUNAS_NATIVE_TESTS") == "1":
        defines.append("GULTALL_ADMIN_RUNAS_NATIVE_TEST")
    c_payload(name, "commands/" + name, defines)


def payloads(qualification=False, system=False):
    with build_lock(BUILD):
        prepare_version()
        profile = Profile.SYSTEM if system else Profile.FIXTURE
        return build_payloads(qualification, system, build_jobs(), profile=profile)


def build_payloads(qualification, system, jobs, kernel=None, *, profile):
    # All build entry points hold build_lock while these shared outputs are in use.
    from build import libraries
    libraries._payload_build = PayloadBuild(ROOT, BUILD, call)
    try:
        return stage_payloads(qualification, system, jobs, kernel, profile=profile)
    finally:
        libraries._payload_build = None


def stage_payloads(qualification, system, jobs, kernel=None, *, profile):
    PAYLOAD_INVENTORY.clear()
    payload_tool(["clang", "-c", "-target", "x86_64-none-elf",
                  "userspace/runtime/gui_marker.S", "-o", BUILD / "gui_marker.o"])
    payload_tool(C_FLAGS + ["userspace/runtime/entry.c", "-o", BUILD / "entry.o"])
    if qualification:
        c_payload("user_progress", "tests/probes/user_progress")
    for role in ["coordinator", "worker"]:
        c_payload("ipc_" + role, "ipc", [role.upper()])
    if profile.application_probes or os.environ.get("GULTALL_INTERPRETERS_TESTS") == "1":
        c_payload("format_probe", "tests/probes/format_probe")
        PAYLOAD_INVENTORY["format_probe"] = "/bin/format_probe"
    c_payload("filesystem", "filesystem")
    filesystem_rust()
    sysroot = build_mlibc(jobs)
    compiler = hosted_rust.build_std(jobs)
    if profile.runtime_probes:
        hosted_rust.compile_program(compiler, sysroot,
                                    ROOT / "userspace/tests/probes/rust_std.rs",
                                    BUILD / "rust_std.elf", cached=True)
        PAYLOAD_INVENTORY["rust_std"] = "/tests/rust_std"
    for library in ("ld", "libc"):
        stem = f"m46a_{library}"
        shutil.copyfile(sysroot / "lib" / f"{library}.so", BUILD / f"{stem}.elf")
        PAYLOAD_INVENTORY[stem] = f"/lib/{library}.so"
    if os.environ.get("GULTALL_DYNAMIC_LINKING_TESTS") == "1":
        dynamic_fixtures(sysroot)
    if profile.runtime_probes:
        for stem in MLIBC_PROBES:
            mlibc_payload(stem, (f"userspace/tests/probes/{stem}.c",), sysroot)
    if os.environ.get("GULTALL_PERF_PROFILE") == "1":
        mlibc_payload("perf_m42b", ("userspace/tests/probes/perf_m42b.c",), sysroot)
    console = BUILD / "hosted_command_console_input.o"
    payload_tool(C_FLAGS + ["-ffunction-sections", "-fdata-sections",
                           "userspace/commands/hosted/console_input.c", "-o", console])
    prepare_awk()
    for stem, sources in HOSTED_TOOLS.items():
        mlibc_payload(stem, sources, sysroot, console=console)
    if profile.runtime_probes:
        c_payload("tls_probe", "tests/probes/tls_probe")
    posix_archive = build_posix()
    posix_tests = os.environ.get("GULTALL_POSIX_TESTS") == "1"
    if posix_tests:
        posix_probes(posix_archive)
    build_settings()
    c_payload("keyboard", "keyboard_line", ["SEAT_CONSUMER"])
    payload_tool(PIC_C_FLAGS + ["userspace/commands/runtime.c", "-o", BUILD / "command_runtime.o"])
    if system:
        fat_includes = ["-I", "vendor/fatfs", "-I", "userspace/services/fat_volume"]
        fat_fixture = os.environ.get("GULTALL_REMOVABLE_FS_TESTS") == "1"
        if fat_fixture:
            fat_includes.append("-DGULTALL_REMOVABLE_FS_TESTS")
            c_payload("fat_isolation_probe", "tests/probes/fat_isolation_probe")
        fat_objects = []
        for source in ("vendor/fatfs/ff.c", "vendor/fatfs/ffunicode.c",
                       "userspace/services/fat_volume/disk.c", "userspace/services/fat_volume/string.c"):
            output = BUILD / f"fat_volume_{Path(source).stem}.o"
            payload_tool(C_FLAGS + fat_includes + [source, "-o", output])
            fat_objects.append(output)
        payload_tool(C_FLAGS + fat_includes + ["userspace/services/fat_volume/server.c",
                                               "-o", BUILD / "fat_volume.o"])
        link_payload("fat_volume", objects=(*fat_objects, BUILD / "command_runtime.o"))
    payload_tool(PIC_C_FLAGS + ["userspace/libraries/command.c", "-o", BUILD / "command_metadata.o"])
    for module in ["manual", "manual_elf", "manual_plain", "markdown", "manual_output", "manual_pager"]:
        payload_tool(C_FLAGS + [f"userspace/libraries/{module}.c", "-o", BUILD / f"{module}.o"])
    graphics_tests = os.environ.get("GULTALL_GRAPHICS_TESTS") == "1"
    desktop_tests = os.environ.get("GULTALL_COMPOSITOR_TESTS") == "1"
    legacy_desktop = (desktop_tests or os.environ.get("GULTALL_LEGACY_DESKTOP_PROBES") == "1"
                      or os.environ.get("GULTALL_FONTS_TESTS") == "1")
    if graphics_tests and desktop_tests:
        raise ValueError("legacy graphics diagnostics and protected desktop tests require separate images")
    # Each shared library or object has a single producer. Wait for these
    # futures before scheduling the applications that consume their results.
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        if not desktop_tests:
            decoder_build = pool.submit(image_decoder_object)
            text_build = pool.submit(build_text)
            encoder_build = pool.submit(launcher_png_objects, encode=True)
        png_build = pool.submit(launcher_png_objects)
        password_build = pool.submit(build_password_hash)
        text_objects = () if desktop_tests else text_build.result()
        password_objects = password_build.result()
        shared = {"compositor": png_build.result()}
        if not desktop_tests:
            encoder, decoder = encoder_build.result(), decoder_build.result()

    if not desktop_tests:
        import pdf_render
        pdf_render.build(sysroot, jobs)
        call(["bash", "tools/archive_reader.sh", sysroot, BUILD / "archive_reader.elf",
              ROOT / "userspace/libexec/archive/main.c"])
        PAYLOAD_INVENTORY["archive_reader"] = "/usr/libexec/archive-reader"
        PAYLOAD_INVENTORY["pdf_render"] = "/usr/libexec/pdf-render"
        build_ui(text_objects)

    programs = [("compositor", text_objects)]
    if legacy_desktop:
        programs.append(("surfacedemo", text_objects))
    if not desktop_tests:
        shared.update(control_panel=shared["compositor"], system_properties=shared["compositor"], desktop_shell=[*encoder, decoder], paint=[*encoder, decoder], stickers=[*encoder, decoder],
                      image_viewer=[*encoder, decoder], clipboard_viewer=[decoder], resource_monitor=[decoder], file_manager=[decoder, *thumbnail_objects()],
                      find_window=[decoder], open=[decoder])
        for name in ("desktop_shell", "terminal", "editor", "find_window", "open", *DESKTOP_APPS, *CARD_GAMES):
            programs.append((name, text_objects))
        if system:
            programs.extend([("greeter", text_objects), ("login_actions", ()), ("runasd", ()),
                             ("mountd", ()), ("network_status", text_objects),
                             ("crashd", ()), ("welcome", text_objects),
                             ("bitblast", (*text_objects, *password_objects))])
    programs.extend([("fetch", ()), ("folder_action", ())])
    payload_tool(PIC_C_FLAGS + ["userspace/commands/error_text.c", "-o", BUILD / "command_error_text.o"])
    syscall = hosted_rust.syscall_library(compiler)
    for stem in ("lspci", "lsusb", "ping"):
        prepare_command(stem)
        elf = BUILD / f"{stem}.elf"
        hosted_rust.compile_program(compiler, sysroot, ROOT / f"userspace/commands/{stem}.rs", elf,
                                    cached=True, syscall=syscall, stack_bytes=65536, strip=True,
                                    objects=(BUILD / f"{stem}_manual.o", BUILD / "command_error_text.o"))
        command_metadata.check_elf(elf)
        PAYLOAD_INVENTORY[stem] = f"/bin/{stem}"
    # Shared inputs are complete. Each task now owns its outputs and sidecars.
    work = [partial(desktop_payload, name, desktop_tests and name in {"compositor", "surfacedemo"},
                    objects, shared.get(name, ()), sysroot) for name, objects in programs]
    work.extend(partial(build_command, name, posix_archive, graphics_tests) for name in COMMANDS)
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        pending = [pool.submit(task) for task in work]
        for future in pending:
            future.result()
    if os.environ.get("GULTALL_RESOURCE_MONITOR_TESTS") == "1":
        c_payload("m38a_probe", "tests/probes/m38a_probe")
    if os.environ.get("GULTALL_STATUS_TRAY_TESTS") == "1":
        desktop_payload("tray_probe", False, ())
    if os.environ.get("GULTALL_TASK_ACTIONS_TESTS") == "1":
        desktop_payload("task_action_probe", False, ())
    if os.environ.get("GULTALL_POWER_PANEL_TESTS") == "1":
        desktop_payload("panel_probe", False, ())
    if os.environ.get("GULTALL_BATTERY_LIFE_STAT_TESTS") == "1":
        desktop_payload("stat_v6_probe", False, ())
    if os.environ.get("GULTALL_CRASHES_TESTS") == "1":
        c_payload("m38b_probe", "tests/probes/m38b_probe")
    if profile.application_probes or os.environ.get("GULTALL_AUTHORITY_POWER_PROBE") == "1":
        c_payload("power_request_probe", "tests/probes/power_request_probe")
    if profile.application_probes or os.environ.get("GULTALL_ACL_PROBE") == "1":
        c_payload("acl_probe", "acl_probe")
    if os.environ.get("GULTALL_ACL_TESTS") == "1":
        c_payload("m33_probe", "m33_probe")
    if os.environ.get("GULTALL_NVME_CONTROL_TESTS") == "1":
        c_payload("block_control_probe", "block_control_probe")
    if os.environ.get("GULTALL_REPAIR_TESTS") == "1":
        c_payload("storage_probe", "storage_probe")
    if os.environ.get("GULTALL_SESSION_PASSWORD_TESTS") == "1":
        payload_tool(DESKTOP_RUST + ["--crate-type=staticlib", "--extern",
                             f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}",
                             "userspace/tests/password_probe.rs", "-o", BUILD / "password_probe.a"])
        link_payload("password_probe", rust=True, objects=password_objects)
    if os.environ.get("GULTALL_EXT4_TESTS") == "1":
        c_payload("m23_probe", "m23_probe")
        c_payload("m23_child", "m23_probe", ["CHILD"])
    if os.environ.get("GULTALL_BLOCK_TESTS") == "1":
        c_payload("klog_probe", "klog_probe")
    if os.environ.get("GULTALL_TERMINAL_TESTS") == "1":
        c_payload("terminal_probe", "terminal_probe")
    if graphics_tests:
        c_payload("graphics_probe", "graphics_probe")
        payload_tool([
            "rustc", "--edition=2024", "--crate-type=staticlib",
            "--target", "x86_64-unknown-none", "-C", "panic=abort", "-C", "opt-level=2",
            "-C", "relocation-model=static", "-C", "no-redzone=yes",
            "--extern", f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}",
            "userspace/tests/graphics_probe.rs", "-o", BUILD / "graphics_probe_rust.a",
        ])
        link_payload("graphics_probe_rust", rust=True)
    if os.environ.get("GULTALL_CONSOLE_TESTS") == "1":
        c_payload("console_probe", "console_probe")
        c_payload("input_authority_probe", "input_authority_probe")
        payload_tool(["rustc", "--edition=2024", "--crate-type=staticlib", "--target", "x86_64-unknown-none", "-C", "panic=abort", "-C", "opt-level=2", "-C", "relocation-model=static", "-C", "no-redzone=yes", "--extern", f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}", "userspace/tests/console_probe.rs", "-o", BUILD / "console_probe_rust.a"])
        link_payload("console_probe_rust", rust=True)
    if os.environ.get("GULTALL_MANUALS_TESTS") == "1":
        c_payload("command_fixture", "command_fixture")
        c_payload("console_geometry_c", "console_geometry")
        payload_tool(["rustc", "--edition=2024", "--crate-type=staticlib", "--target", "x86_64-unknown-none", "-C", "panic=abort", "-C", "opt-level=2", "-C", "relocation-model=static", "-C", "no-redzone=yes", "--extern", f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}", "userspace/tests/console_geometry.rs", "-o", BUILD / "console_geometry_rust.a"])
        link_payload("console_geometry_rust", rust=True)
        for module, source in [("command_metadata", "command"), ("manual", "manual"), ("manual_elf", "manual_elf"), ("manual_plain", "manual_plain"), ("markdown", "markdown"), ("manual_output", "manual_output"), ("manual_pager", "manual_pager")]:
            payload_tool(C_FLAGS + ["-DGULTALL_SYSCALL_TEST", f"userspace/libraries/{source}.c", "-o", BUILD / f"{module}_allocation.o"])
        for budget in MAN_ALLOCATION_CASES:
            stem = f"man_alloc{budget}"
            payload_tool(C_FLAGS + [f"-DMAN_FAIL_AFTER={budget}", "userspace/tests/man_allocation_fixture.c", "-o", BUILD / f"{stem}_allocation.o"])
            c_payload(stem, "commands/man")
        for fault in range(1,5):
            stem=f"man_output{fault}"
            payload_tool(C_FLAGS + [f"-DMAN_OUTPUT_FAULT={fault}", "userspace/tests/man_output_fixture.c", "-o", BUILD / f"{stem}_allocation.o"])
            c_payload(stem,"commands/man")
        for fault in range(1,5):
            stem=f"man_input{fault}"
            payload_tool(C_FLAGS + [f"-DMAN_INPUT_FAULT={fault}", "userspace/tests/man_input_fixture.c", "-o", BUILD / f"{stem}_allocation.o"])
            c_payload(stem,"commands/man")
        raw = (BUILD / "command_fixture.elf").read_bytes()
        old = b'"version":1'
        assert raw.count(old) == 1
        write_changed(BUILD / "command_fixture_bad.elf", raw.replace(old,b'"version":2'))
        PAYLOAD_INVENTORY['command_fixture_bad'] = '/tests/command_fixture_bad'
    prepare_command("shell")
    payload_tool(DESKTOP_RUST + ["--crate-type=staticlib",
          "--extern", f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}",
          *settings_extern(), "userspace/commands/shell/shell.rs", "-o", BUILD / "shell.a"])
    link_payload("shell", rust=True, objects=(BUILD / "command_error_text.o",))
    if os.environ.get("GULTALL_SHELL_INPUT_TESTS") == "1":
        c_payload("m31a_output", "m31a_output")
    if os.environ.get("GULTALL_JOBS_TESTS") == "1":
        c_payload("job_probe", "job_probe")
    if os.environ.get("GULTALL_PIPES_TESTS") == "1":
        c_payload("stream_probe", "stream_probe")
    if os.environ.get("GULTALL_SHELL_TESTS") == "1":
        c_payload("shell_probe", "shell_probe")
        c_payload("shell_environment_probe", "shell_environment_probe")
    if os.environ.get("GULTALL_THINKPAD_TESTS") == "1":
        c_payload("clock_probe", "clock_probe")
        c_payload("scroll_probe", "scroll_probe")
    init_test = os.environ.get("GULTALL_INIT_TEST", "")
    login_tests = os.environ.get("GULTALL_SESSION_LOGIN_TESTS") == "1"
    if init_test in {"exit", "crash", "last_thread", "oom"}:
        c_payload("init", "service_probe", ["INIT_PROBE_" + init_test.upper()])
    elif init_test in {
        "", "missing_directory", "disappeared", "file_allocation", "job_allocation",
        "race_before", "race_after", "race_construct", "race_publish", "equal_deadlines",
        "unreadable", "unreadable_directory", "seat_held",
    }:
        configs = [f"init_{init_test}"] if init_test else []
        if os.environ.get("GULTALL_AUTHORITY_LIFECYCLE_TESTS") == "1":
            configs.append("m38c_lifecycle_test")
        if os.environ.get("GULTALL_AUTHORITY_PROTECTED_OOM_TEST") == "1":
            configs.append("m38c_protected_oom_test")
        if os.environ.get("GULTALL_ADMIN_ACCOUNT_TESTS") == "1":
            configs.append("m37a_account_test")
        if os.environ.get("GULTALL_ADMIN_RUNAS_SMALL_RING_TESTS") == "1":
            configs.append("m37a_runas_small_ring_test")
        if os.environ.get("GULTALL_ADMIN_EXECUTABLE_TESTS") == "1":
            configs.append("m37a_executable_test")
        if os.environ.get("GULTALL_ADMIN_BROKER_TESTS") == "1":
            configs.append("m37a_broker_test")
        if os.environ.get("GULTALL_ADMIN_PROVISION_CUTS") == "1":
            configs.append("m37a_provision_cuts")
        if login_tests:
            configs.append("m32a_login_test")
            c_payload("login_probe", "login_probe")
        if os.environ.get("GULTALL_SESSION_POWER_TESTS") == "1":
            configs.append("m32a_power_test")
        if os.environ.get("GULTALL_SESSION_RECOVERY_TESTS") == "1":
            configs.append("m32a_recovery_test")
        if init_test in {"file_allocation", "job_allocation"}:
            configs.append("init_storage_test")
        if os.environ.get("GULTALL_SERVICE_TESTS") == "1":
            configs.append("init_observe_wait")
        if graphics_tests:
            configs.append("m16_test")
        if desktop_tests:
            configs.append("m17_test")
            if os.environ.get("GULTALL_COMPOSITOR_INIT_FAULT", "0") not in {"0", "1", "2"}:
                raise ValueError("unknown M17 init fault")
        payload_tool(DESKTOP_RUST + ["--crate-type=staticlib",
              *[arg for config in configs for arg in ("--cfg", config)],
              "--extern", f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}",
              *settings_extern(), "userspace/services/init/init.rs", "-o", BUILD / "init.a"])
        link_payload("init", rust=True, objects=password_objects)
    else:
        raise ValueError("unknown GULTALL_INIT_TEST fixture")
    if os.environ.get("GULTALL_SERVICE_TESTS") == "1":
        c_payload("startup_probe", "startup_probe")
        c_payload("seat_service", "seat_service")
        common = ["rustc", "--edition=2024", "--target", "x86_64-unknown-none", "-C", "panic=abort", "-C", "opt-level=2", "-C", "relocation-model=static", "-C", "no-redzone=yes"]
        payload_tool(common + ["--crate-type=staticlib", "--extern", f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}", "userspace/tests/startup.rs", "-o", BUILD / "startup_rust.a"])
        link_payload("startup_rust", rust=True)
        c_payload("service_probe", "service_probe", ["SERVICE_RACE_TEST"] if init_test.startswith("race_") else [])
    if os.environ.get("GULTALL_AUTHORITY_SERVICE_TESTS") == "1":
        c_payload("service_probe", "service_probe")
    if qualification:
        c_payload("elf_probe", "elf_probe")
        c_payload("elf_probe_nx", "elf_probe", ["ELF_DATA_NX"])
        c_payload("elf_probe_ro", "elf_probe", ["ELF_TEXT_WRITE"])
        c_payload("loader_control", "loader_control")
        c_payload("process_probe", "process_probe")
        c_payload("environment_probe", "environment_probe")
        c_payload("seat_probe", "seat_probe")
        c_payload("keyboard_line_test", "keyboard_line", ["LINE_TEST"])
        language_payloads()
        demand_payloads()
        for name in ["semaphore", "sem_cancel", "ipc_tests", "ipc_probe", "sync_probe", "attach_probe", "heap_probe", "vfs_probe", "fs_errors", "fs_failures", "fs_races", "fs_cancel", "device_probe", "keyboard_probe"]:
            c_payload(name, name)
        for name in ["counter", "cancel", "shared", "close", "grant"]:
            stem = f"m6_{name}"
            c_payload(stem, "threads", [stem.upper()])
        for name in ["driver", "busy", "peer", "survivor", "pointers", "bad_rsp", "privileged", "kernel_read", "kernel_write", "text_write", "private_read", "private_write", "stack_exec", "migrate", "zero_state", "victim", "parallel0", "parallel1", "exit", "vm_worker", "vm_siblings", "vm_surface", "vm_retire", "vm_churn", "vm_reuse", "vm_exhaust_exit", "vm_unmapped", "vm_unmapped_local", "vm_reserved", "vm_ro", "vm_nx", "vm_rx", "vm_protect_write", "vm_protect_exec"]:
            c_payload(name, "vm" if name.startswith("vm_") else "tests", [name.upper()])

        c_payload("vm_image_admission", "tests/probes/m46a_image_admission")
        c_payload("vm_image_fill", "tests/probes/m46a_image_fill")
        image_fixture = BUILD / "vm_image_source.elf"
        fixture_object = BUILD / "vm_image_source.o"
        payload_tool([flag for flag in C_FLAGS if flag != "-fno-pic"] + [
            "-fPIC", "userspace/tests/probes/m46a_native_dso.c", "-o", fixture_object])
        payload_tool(["ld.lld", "-shared", "-z", "relro", "-z", "now", "-soname",
                      "vm_image_source.so", "-o", image_fixture, fixture_object])
        PAYLOAD_INVENTORY[image_fixture.stem] = "/tests/vm_image_source.so"

    return assemble(compiler, kernel, legacy_desktop, sysroot, system)


def filesystem_rust():
    common = ["rustc", "--edition=2024", "--target", "x86_64-unknown-none", "-C", "panic=abort", "-C", "opt-level=2", "-C", "relocation-model=static", "-C", "no-redzone=yes"]
    payload_tool(DESKTOP_PIC + ["--crate-name", "gultall_syscall", "--crate-type=rlib", "userspace/libraries/gultall.rs", "-o", BUILD / "libgultall_syscall.rlib"])
    payload_tool(common + ["--crate-type=staticlib", "--extern", f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}", "userspace/tests/filesystem.rs", "-o", BUILD / "filesystem_rust.a"])
    link_payload("filesystem_rust", rust=True)

def language_payloads():
    c_payload("example_c", "example")
    common = ["rustc", "--edition=2024", "--target", "x86_64-unknown-none", "-C", "panic=abort", "-C", "opt-level=2", "-C", "relocation-model=static", "-C", "no-redzone=yes"]
    measured = BUILD / "libgultall_syscall_environment_metrics.rlib"
    payload_tool(common + ["--cfg", "gultall_environment_metrics", "--crate-name", "gultall_syscall",
                   "--crate-type=rlib", "userspace/libraries/gultall.rs", "-o", measured])
    for source, stem in [("environment", "environment_rust"), ("seat", "seat_rust"), ("process", "process_rust"), ("example", "example_rust"), ("binding", "binding_rust"), ("sync_binding", "sync_binding_rust"), ("attach_binding", "attach_binding_rust"), ("device", "device_rust"), ("keyboard", "keyboard_rust")]:
        library = measured if source == "environment" else BUILD / "libgultall_syscall.rlib"
        payload_tool(common + ["--crate-type=staticlib", "--extern", f"gultall_syscall={library}", rust_source(source), "-o", BUILD / f"{stem}.a"])
        link_payload(stem, rust=True)


DEMAND_PAYLOADS = ["worker", "retire", "copy", "copy_oom", "ro_write", "ro_present", "nx",
                   "nx_present", "rx", "released", "boundary", "oom", "survivor"]


def demand_payloads():
    for name in DEMAND_PAYLOADS:
        stem = f"demand_{name}"
        c_payload(stem, "demand", [stem.upper()])
