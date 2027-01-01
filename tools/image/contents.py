"""Select files, licenses and executable paths for the system tree."""
import command_metadata
import json
import os
import pci_names
import re
import shutil
import tempfile
import timezone_data
from build.common import BUILD, LEGACY_DESKTOP_FIXTURES, ROOT, call, native_jobs
from build.libraries import PAYLOAD_INVENTORY, UI_SONAME
from build.programs import (
    FONT_ASSETS, INSTALLER_FILES, MLIBC_PROBES, SESSION_PAYLOADS, SYSTEM_PAYLOADS,
)
from build_cache import write_changed
from pathlib import Path


def wallpaper_files(root):
    """Bundle flat, visible PNG and JPEG sources with their notices."""
    directory = root / "assets/wallpapers"
    files = {
        "/usr/share/wallpapers/README.md": directory / "README.md",
        "/usr/share/wallpapers/LICENSE": root / "LICENSE",
    }
    for source in sorted(directory.iterdir()):
        if (source.suffix.lower() in {".png", ".jpg", ".jpeg"}
                and not source.name.startswith(".") and not source.is_symlink() and source.is_file()):
            files[f"/usr/share/wallpapers/{source.name}"] = source
    return files


def assemble(compiler, kernel, legacy_desktop, sysroot, system):
    system_files = {"/etc/version.jsonc": BUILD / "version.jsonc"}
    if UI_SONAME in PAYLOAD_INVENTORY:
        system_files["/usr/include/gultall/ui.h"] = ROOT / "userspace/libraries/ui.h"
        for name in ("form.c", "lanterns.c", "controls.c", "windows.c", "canvas.ts", "README.txt"):
            system_files[f"/usr/share/examples/{name}"] = ROOT / "userspace/examples" / name
    if system:
        for header in ("gultall.h", "gultall_format.h"):
            system_files[f"/usr/include/gultall/{header}"] = ROOT / "userspace/libraries" / header
        system_files["/etc/mountd.jsonc"] = ROOT / "config/mountd.jsonc"
        if os.environ.get("GULTALL_BATTERY_LIFE_IO_TRACE") == "1" and os.environ.get("GULTALL_BATTERY_LIFE_ATTRIBUTION") == "1":
            system_files["/etc/trace"] = ROOT / "tools/hardware/removable-snapshot.sh"
    system_files["/usr/share/licenses/toybox/LICENSE"] = ROOT / "vendor/toybox/LICENSE"
    system_files["/usr/share/licenses/openbsd/NOTICE"] = ROOT / "vendor/openbsd/NOTICE"
    system_files["/usr/share/fortune/fortunes"] = ROOT / "config/fortunes.txt"
    if "stickers" in PAYLOAD_INVENTORY:
        for asset in sorted((ROOT / "config/stickers").glob("*/*.png")):
            system_files[f"/usr/share/stickers/{asset.parent.name}/{asset.name}"] = asset
    if system or "sunday_drive" in PAYLOAD_INVENTORY:
        kit = ROOT / "vendor/kenney-car-kit"
        system_files["/usr/share/licenses/kenney-car-kit/License.txt"] = kit / "License.txt"
        system_files["/usr/share/car-kit/License.txt"] = kit / "License.txt"
        for name in ("README.md", "vehicles.rgba", "boat.rgba", "roadblock.rgba"):
            system_files[f"/usr/share/car-kit/{name}"] = ROOT / "config/car-kit" / name
        # Ship one complete model format, preserving the material and texture paths.
        models = kit / "Models/OBJ format"
        for asset in sorted(models.rglob("*")):
            if asset.is_file():
                system_files[f"/usr/share/car-kit/models/{asset.relative_to(models)}"] = asset
    if "welcome" in PAYLOAD_INVENTORY:
        system_files["/usr/share/welcome/tips.txt"] = ROOT / "config/welcome-tips.txt"
    system_files["/usr/share/licenses/argon2/LICENSE"] = ROOT / "vendor/argon2/LICENSE"
    system_files["/usr/share/licenses/lodepng/LICENSE"] = ROOT / "vendor/lodepng/LICENSE"
    if "archive_reader" in PAYLOAD_INVENTORY:
        system_files["/usr/share/licenses/archive-reader/NOTICES"] = BUILD / "archive-notices"
    if "pdf_viewer" in PAYLOAD_INVENTORY:
        system_files["/usr/share/documents/Guide.pdf"] = ROOT / "config/pdf-guide.pdf"
        system_files["/usr/share/licenses/pdf-render/NOTICES"] = BUILD / "pdf-licenses.txt"
    if "image_viewer" in PAYLOAD_INVENTORY:
        system_files.update(wallpaper_files(ROOT))
        for name in ("LICENSE-APACHE", "LICENSE-MIT"):
            path = f"/usr/share/licenses/wuffs/{name}"
            source = f"vendor/wuffs/{name}"
            system_files[path] = ROOT / source
    if "editor" in PAYLOAD_INVENTORY:
        grammars = ROOT / "vendor/textmate-grammars"
        for name in ("C", "JSON", "Lua"):
            system_files[f"/usr/share/editor/grammars/{name}.tmLanguage.json"] = grammars / f"{name}.tmLanguage.json"
        for source in sorted((ROOT / "config/editor/grammars").glob("*.tmLanguage.json")):
            system_files[f"/usr/share/editor/grammars/{source.name}"] = source
        for name in ("LICENSE-C", "LICENSE-JSON", "LICENSE-LUA", "LICENSE-VSCODE"):
            system_files[f"/usr/share/licenses/editor-grammars/{name}"] = grammars / name
        system_files["/usr/share/licenses/oniguruma/LICENSE"] = ROOT / "vendor/oniguruma/LICENSE"
    if "font_viewer" in PAYLOAD_INVENTORY:
        path = "/usr/share/licenses/unicode-blocks/LICENSE"
        source = "vendor/unicode-blocks/LICENSE"
        system_files[path] = ROOT / source
    if "system_properties" in PAYLOAD_INVENTORY or "lspci" in PAYLOAD_INVENTORY:
        pci_names.generate(BUILD)
        system_files["/usr/share/hwdata/pci.bin"] = BUILD / "pci.bin"
        system_files["/usr/share/licenses/pci-ids/LICENSE"] = ROOT / "vendor/pci-ids/LICENSE"
    cow_vendor = Path("vendor/rust-cowsay")
    cow_assets = {"/usr/share/licenses/rust-cowsay/LICENSE": cow_vendor / "LICENSE"}
    cow_assets.update({f"/usr/share/cowsay/cows/{name}": cow_vendor / "cows" / name
                       for name in ("default.cow", "otter.cow", "pine.cow")})
    for path, source in cow_assets.items():
        system_files[path] = ROOT / source
    system_files["/usr/share/cal/events.jsonc"] = ROOT / "config/cal-events.jsonc"
    system_files.update(timezone_data.stage(BUILD))
    card_assets = ROOT / "vendor/playing-cards"
    for name in ("french.deck", "neapolitan.deck", "README.md", "LICENSE-french.txt"):
        system_files[f"/usr/share/cards/{name}"] = card_assets / name
    if os.environ.get("GULTALL_FONTS_TESTS") == "1":
        write_changed(BUILD / "m19a-malformed.ttf", b"\x00\x01\x00\x00\xff\xff" + bytes(6))
        system_files["/tests/m19a-malformed.ttf"] = BUILD / "m19a-malformed.ttf"
    for name, source in FONT_ASSETS.items():
        system_files[f"/usr/fonts/{name}"] = ROOT / source
    for dependency in ("sbase", "onetrueawk", "zlib", "tjpgd"):
        system_files[f"/usr/share/licenses/{dependency}/LICENSE"] = ROOT / "vendor" / dependency / "LICENSE"
    system_files["/usr/share/licenses/sbase/NOTICE"] = ROOT / "vendor/sbase/NOTICE"
    # Libraries are distributed even when the language probes are omitted.
    system_files["/usr/share/licenses/rust/COPYRIGHT-library.html"] = (
        compiler.parents[1] / "share/doc/rust/COPYRIGHT-library.html")
    vendor = ROOT / "vendor/mlibc"
    system_files["/usr/share/licenses/mlibc/LICENSE"] = vendor / "LICENSE"
    system_files["/usr/share/licenses/mlibc/compiler-rt.LICENSE"] = (
        vendor / "sysdeps/gultall/compiler-rt/LICENSE.TXT")
    for dependency in ("frigg", "libsmarter"):
        system_files[f"/usr/share/licenses/mlibc/{dependency}.LICENSE"] = (
            vendor / "subprojects" / dependency / "LICENSE")
    for dependency in ("freestnd-c-hdrs", "freestnd-cxx-hdrs"):
        for notice in ("COPYING", "COPYING3", "COPYING.RUNTIME"):
            system_files[f"/usr/share/licenses/mlibc/{dependency}/{notice}"] = (
                vendor / "subprojects" / dependency / notice)
    if "editor" in PAYLOAD_INVENTORY:
        vendor = ROOT / "vendor/noto-emoji"
        system_files["/usr/share/emoji/atlas.rgba"] = vendor / "atlas.rgba"
        for name in ("ARTWORK-LICENSE", "FLAGS-LICENSE", "UNICODE-LICENSE", "README.md"):
            system_files[f"/usr/share/licenses/noto-emoji/{name}"] = vendor / name
        for name in ("COPYRIGHT", "LICENSE-APACHE", "LICENSE-MIT"):
            system_files[f"/usr/share/licenses/unicode-segmentation/{name}"] = (
                ROOT / "vendor/unicode-segmentation" / name)
    if os.environ.get("GULTALL_FONTS_TESTS") == "1":
        system_files["/usr/fonts/Invalid.ttf"] = BUILD / "m19a-malformed.ttf"
    for name in ("fonts", "compositor", "desktop", "shell", "editor", "terminal", "clipboard", "ls", "file-associations"):
        setting = name.upper().replace("-", "_")
        source = Path(os.environ.get(f"GULTALL_{setting}_CONFIG", ROOT / f"config/{name}.jsonc"))
        write_changed(BUILD / f"{name}.jsonc", source.read_bytes())
        system_files[f"/etc/{name}.jsonc"] = BUILD / f"{name}.jsonc"
    launcher_assets = [
        *[(f"/usr/launcher/{file.name}", file) for file in sorted(Path("config/launcher").glob("*.jsonc"))],
        ("/usr/images/launcher/screenshot.png", Path("assets/icons/screenshot.png")),
        *[(f"/usr/icons/{name}.png", Path(f"assets/icons/{name}.png"))
          for name in ("folder", "text-file", "program", "sand-sparks", "sunday-drive")],
        *[(f"/usr/icons/{file.name}", file) for file in sorted(Path("assets/icons/files").glob("*.png"))],
    ]
    if legacy_desktop:
        fixtures = LEGACY_DESKTOP_FIXTURES.relative_to(ROOT)
        launcher_assets.extend((f"/usr/launcher/{file.name}", file)
                               for file in sorted((fixtures / "launcher").glob("*.jsonc")))
        launcher_assets.extend((f"/usr/images/launcher/{name}.png", fixtures / "icons" / f"{name}.png")
                               for name in ("font-demo", "teal-demo", "amber-demo"))
    for path, source in launcher_assets:
        system_files[path] = ROOT / source
    if "perf_m42b" in PAYLOAD_INVENTORY:
        for size, count in ((4096, 64), (65536, 16)):
            # Separate extents make the first read of each workload independent.
            data = bytes(((i * 29) ^ (i >> 9) ^ (i >> 15) ^ 42) & 255
                         for i in range(size * count))
            for order in range(2):
                name = f"perf-{size}-{order}"
                source = BUILD / name
                write_changed(source, data)
                system_files[f"/tests/{name}"] = source
    for stem, path in sorted(PAYLOAD_INVENTORY.items()):
        if path in INSTALLER_FILES or stem in SESSION_PAYLOADS:
            system_files[path] = BUILD / f"{stem}.elf"
            continue
        if (not system or stem in SYSTEM_PAYLOADS or stem in MLIBC_PROBES
                or stem == UI_SONAME or stem.startswith(("m46a_", "libm46a_")) or stem in {
            "surfacedemo", "m38a_probe", "m38b_probe", "power_request_probe", "tray_probe",
            "task_action_probe", "panel_probe", "stat_v6_probe", "block_control_probe", "storage_probe", "perf_m42b",
            "fat_isolation_probe", "format_probe",
            "password_probe", "login_probe", "m31a_output", "job_probe", "stream_probe",
            "posix_probe", "posix_probe_rust", "tls_probe", "m23_probe", "acl_probe", "m33_probe",
            "clock_probe", "scroll_probe", "service_probe", "terminal_probe", "rust_std",
        }):
            system_files[path] = BUILD / f"{stem}.elf"
    if "/bin/disk" in system_files and "/bin/shell" in system_files:
        for name in ("mount", "unmount"):
            system_files[f"/bin/{name}"] = ROOT / "userspace/commands" / name
            PAYLOAD_INVENTORY[name] = f"/bin/{name}"
    if "m46a_loader_errors" in PAYLOAD_INVENTORY:
        # Omitted from PAYLOAD_INVENTORY so populate_system_acls assigns 0644 (no execute right).
        system_files["/tests/m46a_origin/denied/libm46a_native.so"] = BUILD / "libm46a_native.elf"
    config = Path(os.environ.get("GULTALL_INIT_CONFIG", ROOT / "config/init"))
    for file in sorted(config.iterdir()):
        if file.is_file() and (not system or "GULTALL_INIT_CONFIG" in os.environ
                               or file.name in {"desktop.jsonc", "shell.jsonc", "crashd.jsonc",
                                                "runasd.jsonc", "greeter.jsonc", "desktop-shell.jsonc",
                                                "login-actions.jsonc", "maintenance-shell.jsonc",
                                                "mountd.jsonc", "network-status.jsonc"}):
            if not re.fullmatch(r"[A-Za-z0-9_.-]+", file.name):
                raise ValueError("unsupported packaged config filename")
            system_files[f"/etc/init/services/{file.name}"] = file
    for file in sorted((config / "targets").glob("*.jsonc")):
        if not re.fullmatch(r"[A-Za-z0-9_.-]+", file.name):
            raise ValueError("unsupported packaged target filename")
        system_files[f"/etc/init/targets/{file.name}"] = file
    if os.environ.get("GULTALL_REPAIR_TESTS") == "1":
        service = BUILD / "qualification-storage-fixture.jsonc"
        write_changed(service, (json.dumps({
            "version": 2,
            "path": "/tests/storage_probe",
            "args": ["storage_probe"],
            "wait": "once",
            "grants": [{"name": "qualification-storage-fixture"}],
        }) + "\n").encode())
        system_files["/etc/init/services/qualification-storage-fixture.jsonc"] = service
    if system:
        from toolchain import developer_image
        import crash_report
        # The long native build can use the kernel's workers once Cargo exits.
        if kernel is not None:
            kernel.result()
        stage = developer_image.build_tools(sysroot, native_jobs())
        add_developer_tools(stage, system_files, PAYLOAD_INVENTORY, crash_report.build(sysroot, native_jobs()))
        PAYLOAD_INVENTORY["crash_notice"] = "/etc/login.d/crash-notice"
        system_files["/etc/login.d/crash-notice"] = ROOT / "config/crash-notice"
        if UI_SONAME in PAYLOAD_INVENTORY:
            with tempfile.TemporaryDirectory(dir=BUILD) as scratch:
                temp = Path(scratch)
                cc, _ = developer_image.cross_compilers(temp, sysroot, stage)
                (temp / "gultall").mkdir()
                shutil.copyfile(ROOT / "userspace/libraries/ui.h", temp / "gultall/ui.h")
                for name, source in (("greeting", "form"), ("lanterns", "lanterns"), ("controls", "controls")):
                    binary = BUILD / f"example-{name}.elf"
                    call([cc, "-g", "-O0", "-I", temp, ROOT / f"userspace/examples/{source}.c",
                          BUILD / f"{UI_SONAME}.elf", "-o", binary])
                    PAYLOAD_INVENTORY[binary.stem] = f"/bin/{name}"
                    system_files[f"/bin/{name}"] = binary
    (BUILD / "payload_inventory.json").write_text(json.dumps(PAYLOAD_INVENTORY, sort_keys=True, indent=2) + "\n")
    return system_files


def add_developer_tools(stage, files, inventory, report):
    """Include the same SDK, tools and manuals on live media and in the installer."""
    definitions = ROOT / "userspace/commands/definitions"
    programs = ("clang", "ld.lld", "llvm-ar", "crash-report", "samu", "lua", "luac", "qjs", "rad", "rad-runner",
                "app-studio",
                "micropython", "re2c", "byacc", "yacc", "lemon", "flex", "m4")
    for name in programs:
        if name != "crash-report" and not (stage / "bin" / name).is_file():
            raise ValueError(f"incomplete developer tools, missing {name}")
    for source in [report, *sorted(stage.rglob("*"))]:
        if not source.is_file():
            continue
        path = "/bin/crash-report" if source == report else "/" + source.relative_to(stage).as_posix()
        if path in files or path == "/bin/clang++":
            raise ValueError(f"developer toolchain conflicts with system file {path}")
        if source == report or (source.parent == stage / "bin" and source.name in programs):
            name = "byacc" if source.name == "yacc" else source.name
            bundle, _ = command_metadata.compile_definition(definitions / f"{name}.jsonc")
            manual = BUILD / f"{name}.manual.json"
            write_changed(manual, command_metadata.encode(bundle))
            target = BUILD / f"hosted-{source.name}.elf"
            call(["llvm-objcopy", "--add-section", f".gultall.command={manual}", source, target])
            inventory[target.stem] = path
            source = target
        elif path.endswith(".so"):
            inventory[source.name] = path
        files[path] = source
