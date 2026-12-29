"""Compile and link the userspace runtime, libraries and command objects."""
import command_metadata
import gzip
import hashlib
import json
import os
import shutil
import subprocess
import tarfile
import tempfile
from build.common import BUILD, LEGACY_DESKTOP_FIXTURES, ROOT, call
from build.programs import (
    APPLICATION_ICONS, AWK_GENERATED, BOARD_GAMES, CARD_GAMES, C_FLAGS, DESKTOP_APPS,
    DOCUMENTED_PAYLOADS, HOSTED_TOOLS, INSTALLER_FILES, MAN_TEST_PAYLOADS, NORMAL_PAYLOADS,
    SESSION_PAYLOADS, c_source, payload_basename, rust_source,
)
from build_cache import extract_changed, file_state, write_changed
from pathlib import Path


_payload_build = None
# The linked payload inventory supplies the ext4 staging tree.
PAYLOAD_INVENTORY = {}
def link_payload(stem, rust=False, objects=(), ui_sysroot=None):
    if stem in UI_APPS - {"open"} or stem in {"bitblast", "calculator", "surfacedemo"}:
        objects = (*objects, BUILD / "gui_marker.o")
    if stem in APPLICATION_ICONS:
        icons = LEGACY_DESKTOP_FIXTURES / "icons" if stem == "surfacedemo" else ROOT / "assets/icons"
        icon = icons / f"{APPLICATION_ICONS[stem]}.png"
        assembly, obj = BUILD / f"{stem}_icon.S", BUILD / f"{stem}_icon.o"
        write_changed(assembly, f'.section .gultall.icon,"",@progbits\n.incbin "{icon}"\n'.encode())
        payload_tool(["clang", "-c", "-target", "x86_64-none-elf", assembly, "-o", obj], inputs=(icon,))
        objects = (*objects, obj)
    if ui_sysroot is None:
        flags = ["-T", "userspace/runtime/link.ld"]
        entry = BUILD / "entry.o"
        libraries = []
    else:
        flags = ["-pie", "-T", "userspace/runtime/ui-pie.ld", "-z", "relro", "-z", "now",
                 "-z", "stack-size=262144", "--dynamic-linker", "/lib/ld.so"]
        entry = ui_sysroot / "ncrt1.o"
        libraries = [BUILD / f"{UI_SONAME}.elf", ui_sysroot / "ld.so"]
    payload_tool(["ld.lld", *flags, "-o",
          BUILD / f"{stem}.elf", entry, BUILD / f"{stem}.{'a' if rust else 'o'}"] +
         ([BUILD / f"{name}{'_allocation' if stem in MAN_TEST_PAYLOADS else ''}.o" for name in ["manual", "manual_elf", "manual_plain", "markdown", "manual_output", "manual_pager"]] if stem == "man" or stem in MAN_TEST_PAYLOADS else []) +
         ([BUILD / "command_metadata_allocation.o", BUILD / f"{stem}_allocation.o"] if stem in MAN_TEST_PAYLOADS else []) +
         (([BUILD / "command_metadata.o"] if stem not in MAN_TEST_PAYLOADS else []) + [BUILD / f"{stem}_definition.o", BUILD / f"{stem}_manual.o"] if stem in DOCUMENTED_PAYLOADS else []) +
         ([BUILD / "command_runtime.o"] if stem in DOCUMENTED_PAYLOADS or stem in {"shell_probe", "shell_environment_probe", "clock_probe", "scroll_probe"} else []) +
         (["--defsym=image_start=0x410020"] if stem.startswith("elf_probe") else []) +
         (["--strip-debug"] if stem in {"compositor", "desktop_shell", "surfacedemo", "terminal", "editor", "bitblast", "cowsay", "welcome", "find_window"} or stem in CARD_GAMES or stem in DESKTOP_APPS else []) +
         (["--gc-sections"] if rust or stem in {"cowsay", "now", "cal"} else []) + list(objects) + libraries)
    if stem in DOCUMENTED_PAYLOADS:
        command_metadata.check_elf(BUILD / f"{stem}.elf")
    category = "bin" if stem in NORMAL_PAYLOADS or stem == "surfacedemo" or f"/bin/{stem}" in INSTALLER_FILES else "tests"
    executable = payload_basename(stem)
    PAYLOAD_INVENTORY[stem] = SESSION_PAYLOADS.get(stem, f"/{category}/{executable}")


def prepare_command(stem, defines=(), c_flags=C_FLAGS):
    if stem in DOCUMENTED_PAYLOADS:
        definitions = LEGACY_DESKTOP_FIXTURES / "commands" if stem == "surfacedemo" else ROOT / "userspace/commands/definitions"
        definition = definitions / f"{'man' if stem in MAN_TEST_PAYLOADS else stem}.jsonc"
        bundle, dependencies = command_metadata.compile_definition(definition)
        if stem in MAN_TEST_PAYLOADS:
            bundle["commands"][0]["aliases"].append(stem)
            defines = [*defines, "GULTALL_SYSCALL_TEST"]
        if not any(payload_basename(stem) in [c['id']] + c['aliases'] for c in bundle['commands']):
            raise ValueError(f"{definition}: packaged basename does not match bundle")
        raw = command_metadata.encode(bundle)
        (BUILD / f"{stem}.manual.json").write_bytes(raw)
        # Re-read the definition and all referenced prose before reuse.
        (BUILD / f"{stem}.manual.dependencies.json").write_text(json.dumps([str(definition), *map(str, dependencies)]))
        tables = BUILD / f"{stem}_definition.c"
        write_changed(tables, command_metadata.generate_c(bundle).encode())
        payload_tool(c_flags + (["-DGULTALL_SYSCALL_TEST"] if stem in MAN_TEST_PAYLOADS else []) + ["-I", "userspace/libraries", tables, "-o", BUILD / f"{stem}_definition.o"])
        assembly = BUILD / f"{stem}_manual.S"
        write_changed(assembly, ('.section .gultall.command,"",@progbits\n.balign 1\n' +
                            '\n'.join('.byte ' + ','.join(map(str, raw[i:i+64])) for i in range(0,len(raw),64)) + '\n').encode())
        payload_tool(["clang", "-c", "-target", "x86_64-none-elf", assembly, "-o", BUILD / f"{stem}_manual.o"])
        if next(c for c in bundle['commands'] if c['id'] == bundle['default'])['parser'] == 'generated':
            defines = [*defines, "GULTALL_GENERATED_COMMAND", "payload_main=command_main"]
    return defines


def c_payload(stem, source, defines=(), objects=()):
    defines = prepare_command(stem, defines)
    payload_tool(C_FLAGS + [f"-D{name}" for name in defines] +
         [c_source(source), "-o", BUILD / f"{stem}.o"])
    settings = (BUILD / "settings_c.a",) if stem in {"ls", "now", "cal"} else ()
    link_payload(stem, objects=settings + objects)



def build_mlibc(jobs):
    """Build the pinned static and shared sysroot from local sources under build_lock."""
    source = ROOT / "vendor/mlibc"
    cross = ROOT / "config/toolchains/mlibc-x86_64.ini"
    meson = os.environ.get("GULTALL_MESON", "meson")
    options = (
        "--wrap-mode=nodownload", "--force-fallback-for=frigg,libsmarter,freestnd-c-hdrs,freestnd-cxx-hdrs",
        "--prefix=/", "--libdir=lib", "--buildtype=release", "-Ddefault_library=both",
        "-Dposix_option=enabled", "-Dglibc_option=disabled", "-Dlinux_option=disabled",
        "-Dbsd_option=disabled", "-Duse_freestnd_hdrs=enabled", "-Dlibgcc_dependency=false",
    )
    if os.environ.get("GULTALL_DYNAMIC_LINKING_TESTS") == "1":
        options += ("-Dgultall_rtld_tests=true",)
    digest = hashlib.sha256(json.dumps(options).encode())
    for path in sorted((*source.rglob("*"), cross, ROOT / "userspace/libraries/gultall.h")):
        digest.update(str(path.relative_to(ROOT)).encode() + b"\0")
        if path.is_symlink():
            digest.update(os.readlink(path).encode() + b"\0")
        elif path.is_file():
            digest.update(hashlib.sha256(path.read_bytes()).digest())
    for name in (meson, "ninja", "clang", "clang++", "ld.lld", "llvm-ar", "llvm-strip"):
        path = shutil.which(name)
        if path is None:
            raise FileNotFoundError(f"mlibc build requires {name}")
        digest.update(json.dumps((path, file_state(Path(path)))).encode())

    directory = BUILD / "mlibc" / digest.hexdigest()
    obj, sysroot = directory / "obj", directory / "sysroot"
    stamp = directory / "installed.json"
    required = {"lib/crt1.o", "lib/Scrt1.o", "lib/ncrt1.o", "lib/crtbeginS.o",
                "lib/crtendS.o", "lib/ld.so", "lib/libc.a", "lib/libc.so", "include/stdio.h"}
    if stamp.is_file():
        try:
            entries = json.loads(stamp.read_text())
            if (isinstance(entries, dict) and required <= entries.keys()
                    and all(file_state(sysroot / name) == state for name, state in entries.items())):
                return sysroot
        except (OSError, ValueError):
            pass
    directory.mkdir(parents=True, exist_ok=True)
    # A failed or damaged output can be reconstructed from its pinned inputs.
    shutil.rmtree(obj, ignore_errors=True)
    shutil.rmtree(sysroot, ignore_errors=True)
    call([meson, "setup", obj, source, "--cross-file", cross, *options])
    call([meson, "compile", "-C", obj, "-j", jobs])
    call([meson, "install", "-C", obj, "--no-rebuild", "--destdir", sysroot])
    entries = {str(path.relative_to(sysroot)): file_state(path)
               for path in sorted(sysroot.rglob("*")) if path.is_file()}
    if missing := required - entries.keys():
        raise ValueError(f"mlibc did not install {', '.join(sorted(missing))}")
    write_changed(stamp, json.dumps(entries, sort_keys=True).encode())
    return sysroot


def prepare_awk():
    source = ROOT / "vendor/onetrueawk"
    AWK_GENERATED.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=AWK_GENERATED) as scratch:
        work = Path(scratch)
        subprocess.run(
            ["bison", "--no-lines", "-d", "-o", "awkgram.tab.c", source / "awkgram.y"],
            cwd=work, check=True,
        )
        call(["clang", "-I", work, source / "maketab.c", "-o", work / "maketab"])
        table = subprocess.check_output([work / "maketab", work / "awkgram.tab.h"])
        for name in ("awkgram.tab.c", "awkgram.tab.h"):
            write_changed(AWK_GENERATED / name, (work / name).read_bytes())
        write_changed(AWK_GENERATED / "proctab.c", table)


def mlibc_payload(stem, sources, sysroot, *, console=None):
    prepare_command(stem)
    elf = BUILD / f"{stem}.elf"
    lib = sysroot / "lib"
    flags = [flag for flag in C_FLAGS if flag != "-ffreestanding"]
    flags += ["-D_GNU_SOURCE" if console else "-D_POSIX_C_SOURCE=200809L",
              "-I", sysroot / "include"]
    if console:
        flags += ["-fno-builtin"]
    if stem == "awk":
        flags += ["-I", "vendor/onetrueawk", "-I", AWK_GENERATED,
                  "-Wno-unused-parameter", "-Wno-sign-compare"]
    if stem in ("sed", "expr"):
        flags += ["-Wno-unused-parameter", "-Wno-sign-compare"]
    objects = []
    for source in sources:
        obj = BUILD / f"{stem}_{Path(source).stem}.o" if console else BUILD / f"{stem}.o"
        payload_tool(flags + [source, "-o", obj])
        objects.append(obj)
    if console:
        objects.append(console)
    if stem in DOCUMENTED_PAYLOADS:
        objects.append(BUILD / f"{stem}_manual.o")
    payload_tool(["ld.lld", "--gc-sections", "-T", "userspace/runtime/mlibc.ld", "-o", elf,
                  lib / "crt1.o", *objects, lib / "libc.a"])
    if stem in DOCUMENTED_PAYLOADS:
        command_metadata.check_elf(elf)
    PAYLOAD_INVENTORY[stem] = f"/{'bin' if stem in HOSTED_TOOLS else 'tests'}/{stem}"


def dynamic_fixtures(sysroot):
    lib = sysroot / "lib"
    sdk = "userspace/tests/probes"
    bind_now = ["-z", "relro", "-z", "now"]

    def obj(stem, *, cpp=False, pie=False, source=None, defines=()):
        compiler = [*C_FLAGS]
        compiler.remove("-fno-pic")
        args = ["-fPIE", "-fno-direct-access-external-data"] if pie else ["-fPIC"]
        if pie:
            args += ["-fstack-protector-strong"]
        if cpp:
            args += ["-x", "c++", "-fno-exceptions", "-fno-rtti"]
        output = BUILD / f"{stem}.o"
        extension = "cpp" if cpp else "c"
        payload_tool(compiler + args + ["-D_GNU_SOURCE", "-I", sysroot / "include",
                                        *defines, f"{sdk}/{source or stem}.{extension}", "-o", output])
        return output

    def dso(name, source, libraries, *, flags=(), artifact=None):
        output = BUILD / f"{artifact or name}.elf"
        payload_tool(["ld.lld", "-shared", *bind_now, *flags, "-soname", f"{name}.so", "-o", output,
                      lib / "crtbeginS.o", source, *libraries, lib / "crtendS.o"])
        return output

    def pie(stem, entry, source, libraries, *, flags=()):
        payload_tool(["ld.lld", "-pie", *bind_now, *flags, "--gc-sections", "--dynamic-linker", "/lib/ld.so",
                      "-o", BUILD / f"{stem}.elf", lib / entry, lib / "crtbeginS.o", source,
                      *libraries, lib / "crtendS.o"])
        PAYLOAD_INVENTORY[stem] = f"/tests/{stem}"

    native = dso("libm46a_native", obj("m46a_native_dso"), [])
    syslib = BUILD / "libm46a_syscall.rlib"
    rust = ["rustc", "--edition=2024", "--target", "x86_64-unknown-none",
            "-C", "panic=abort", "-C", "opt-level=s", "-C", "relocation-model=pic",
            "-C", "no-redzone=yes"]
    payload_tool(rust + ["--crate-type=rlib", "--crate-name", "gultall_syscall",
                        "userspace/libraries/gultall.rs", "-o", syslib])
    native_probe = BUILD / "m46a_native.a"
    payload_tool(rust + ["--crate-type=staticlib", "--extern", f"gultall_syscall={syslib}",
                        f"{sdk}/m46a_native.rs", "-o", native_probe])
    pie("m46a_native", "ncrt1.o", native_probe, [native, lib / "ld.so"])
    c_payload("m46a_native_spawner", "tests/probes/m46a_native_spawner")
    c_payload("m46a_syscalls", "tests/probes/m46a_syscalls", ["PAYLOAD_NORMAL"])
    libc = lib / "libc.so"
    ctor_obj = obj("m46a_hosted_ctor")
    ctor = dso("libm46a_hosted_ctor", ctor_obj, [libc])
    missing = dso("libm46a_hosted_missing", ctor_obj, [libc])
    child = obj("m46a_hosted_child", pie=True)
    pie("m46a_hosted_child", "Scrt1.o", child, [ctor, libc])
    pie("m46a_hosted_peer", "Scrt1.o", child, [ctor, libc])
    pie("m46a_hosted_missing", "Scrt1.o", child, [missing, libc])
    mlibc_payload("m46a_hosted_spawner", [f"{sdk}/m46a_hosted_spawner.c"], sysroot)
    tls = dso("libm46a_hosted_tls", obj("m46a_hosted_tls_plugin", cpp=True), [libc])
    pie("m46a_hosted_tls", "Scrt1.o", obj("m46a_hosted_tls", pie=True), [libc])
    pie("m46a_introspection", "Scrt1.o", obj("m46a_introspection", pie=True), [libc])
    pie("m46a_tls_churn", "Scrt1.o", obj("m46a_tls_churn", pie=True), [libc, lib / "ld.so"])
    # Bootstrap A with the final SONAME so B records A as a dependency.
    def cycle_member(member, value):
        return obj(f"m46a_cycle_{member}", source="m46a_cycle",
                   defines=(f"-DM46A_MEMBER=m46a_cycle_{member}", f"-DM46A_VALUE={value}"))

    a, b, c = (cycle_member(member, value) for value, member in enumerate("abc", 1))
    bootstrap = dso("libm46a_cycle_a", a, [], artifact="libm46a_cycle_bootstrap")
    cycle_b = dso("libm46a_cycle_b", b, [bootstrap])
    cycle_c = dso("libm46a_cycle_c", c, [])
    cycle_a = dso("libm46a_cycle_a", a, [cycle_b, cycle_c])
    malformed = BUILD / "libm46a_malformed.elf"
    write_changed(malformed, b"\x7fELF")
    PAYLOAD_INVENTORY[malformed.stem] = "/lib/libm46a_malformed.so"
    registration = dso("libm46a_tls_register", obj("m46a_tls_register"), [libc])
    unresolved = dso("libm46a_unresolved", obj("m46a_unresolved"), [])
    unsupported = dso("libm46a_unsupported", c, [],
                      flags=("--disable-new-dtags", "-rpath", "/lib"))
    poison = dso("libm46a_poison", obj("m46a_poison"), [libc])
    origin_dep = dso("libm46a_origin_dep", obj("m46a_origin_dep"), [native],
                     flags=("-rpath", "$ORIGIN"))
    pie("m46a_origin_startup", "Scrt1.o",
        obj("m46a_origin_startup", source="m46a_origin_dep", pie=True,
            defines=("-DM46A_ORIGIN_MAIN",)),
        [native, libc], flags=("-rpath", "$ORIGIN"))
    for case in ("malformed", "unsupported", "denied", "fallback"):
        dep_stem = f"m46a_origin_dep_{case}"
        shutil.copyfile(origin_dep, BUILD / f"{dep_stem}.elf")
        PAYLOAD_INVENTORY[dep_stem] = f"/tests/m46a_origin/{case}/libm46a_origin_dep.so"
        app_stem = f"m46a_origin_startup_{case}"
        shutil.copyfile(BUILD / "m46a_origin_startup.elf", BUILD / f"{app_stem}.elf")
        PAYLOAD_INVENTORY[app_stem] = f"/tests/m46a_origin/{case}/m46a_origin_startup"
    for case, candidate_elf in (("malformed", malformed), ("unsupported", unsupported)):
        cand_stem = f"m46a_origin_cand_{case}"
        shutil.copyfile(candidate_elf, BUILD / f"{cand_stem}.elf")
        PAYLOAD_INVENTORY[cand_stem] = f"/tests/m46a_origin/{case}/libm46a_native.so"
    pie("m46a_loader_errors", "Scrt1.o", obj("m46a_loader_errors", pie=True), [libc, lib / "ld.so"],
        flags=("--export-dynamic-symbol=m46a_record",))
    pie("m46a_protected", "Scrt1.o", obj("m46a_protected", pie=True), [libc])
    for library in (native, ctor, tls, cycle_a, cycle_b, cycle_c, registration, unresolved,
                    unsupported, poison, origin_dep):
        PAYLOAD_INVENTORY[library.stem] = f"/lib/{library.stem}.so"


def build_posix():
    obj = BUILD / "gultall_posix.o"
    archive = BUILD / "libgultall_posix.a"
    payload_tool(C_FLAGS + ["userspace/libraries/posix/gultall_posix.c", "-o", obj])
    payload_tool(["llvm-ar", "rcs", archive, obj])
    payload_tool(["rustc", "--edition=2024", "--crate-type=rlib", "--target", "x86_64-unknown-none",
          "--crate-name", "gultall_posix", "-C", "opt-level=2",
          "userspace/libraries/posix/gultall_posix.rs", "-o", BUILD / "libgultall_posix.rlib"])
    return archive


def posix_probes(archive, stem="posix_probe", source="posix_probe"):
    c_payload(stem, source, objects=(archive,))
    rust_stem = stem + "_rust"
    payload_tool(["rustc", "--edition=2024", "--crate-type=staticlib", "--target", "x86_64-unknown-none",
          "-C", "panic=abort", "-C", "opt-level=2", "-C", "relocation-model=static",
          "-C", "no-redzone=yes", "--extern", f"gultall_posix={BUILD / 'libgultall_posix.rlib'}",
          "--extern", f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}",
          rust_source(source), "-o", BUILD / f"{rust_stem}.a"])
    link_payload(rust_stem, rust=True, objects=(archive,))


FT_MODULES = ("base/ftbase", "base/ftdebug", "truetype/truetype", "sfnt/sfnt", "smooth/smooth")
FONT_PORT = ("freetype/platform.c", "freetype/jump.S", "font.c", "font_config.c")
DESKTOP_RUST = ["rustc", "--edition=2024", "--target", "x86_64-unknown-none", "-C", "panic=abort",
                "-C", "opt-level=2", "-C", "relocation-model=static", "-C", "no-redzone=yes"]


PIC_C_FLAGS = [flag for flag in C_FLAGS if flag != "-fno-pic"] + ["-fPIC"]
DESKTOP_PIC = ["relocation-model=pic" if flag == "relocation-model=static" else flag
               for flag in DESKTOP_RUST]


def build_text():
    payload_tool(DESKTOP_PIC + ["--crate-type=rlib", "--crate-name=unicode_segmentation",
                   "vendor/unicode-segmentation/src/lib.rs", "-o", BUILD / "libunicode_segmentation.rlib"])
    payload_tool(DESKTOP_PIC + ["--crate-type=rlib", "--crate-name=gultall_text", "userspace/libraries/text.rs",
                   "-o", BUILD / "libgultall_text.rlib"])
    archive = ROOT / "vendor/freetype/freetype-2.15.0.tar.gz"
    digest = "87c7f1f8699b91e89f773f7dcfa505b044e1dae67f62a55d4e29c3afdcac4fb8"
    if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
        raise ValueError("vendored FreeType checksum mismatch")
    source = BUILD / "freetype-VER-2-15-0"
    with tarfile.open(archive) as package:
        extract_changed(package, BUILD)
    port = ROOT / "userspace/libraries/freetype"
    flags = PIC_C_FLAGS + ["-ffunction-sections", "-fdata-sections",
                       '-DFT_CONFIG_OPTIONS_H="options.h"', "-I", port, "-I", source / "include"]
    sources = [source / "src" / (name + ".c") for name in FT_MODULES]
    for file in sources:
        payload_tool(flags + ["-DFT2_BUILD_LIBRARY", "-Wno-unused-variable", "-Wno-unused-function", "-include", port / "platform.h", file,
                      "-o", BUILD / f"font_{file.stem}.o"])
    for file in (port.parent / name for name in FONT_PORT):
        payload_tool(flags + [file, "-o", BUILD / f"font_{file.stem}.o"])
    return [BUILD / f"font_{Path(name).stem}.o" for name in FT_MODULES + FONT_PORT]


def launcher_png_objects(encode=False):
    flags = PIC_C_FLAGS + ["-I", "vendor/lodepng", "-I", "userspace/libraries/launcher_port",
        *[f"-DLODEPNG_NO_COMPILE_{part}" for part in
          ("ALLOCATORS", "DISK", "ANCILLARY_CHUNKS", "ERROR_TEXT")]]
    flags += ["-DGULTALL_PNG_ENCODER"] if encode else ["-DLODEPNG_NO_COMPILE_ENCODER"]
    sources = ["vendor/lodepng/lodepng.c", "userspace/libraries/launcher_png.c"]
    if encode:
        sources.append("userspace/libraries/png_encode.c")
    objects = []
    for source in sources:
        suffix = "_encode" if encode else ""
        obj = BUILD / f"{Path(source).stem}{suffix}.o"
        payload_tool(flags + [source, "-o", obj])
        objects.append(obj)
    return objects


def prepare_image_decoder():
    source = (ROOT / "vendor/wuffs/wuffs-v0.4.0-alpha.12.c.gz").read_bytes()
    digest = "0b0fe14ca37e5d9e6f0e2ab4d7c2c2b2ccb0696782fccb935dcbfc946dbd3331"
    if hashlib.sha256(source).hexdigest() != digest:
        raise ValueError("vendored Wuffs checksum mismatch")
    directory = BUILD / "wuffs"
    directory.mkdir(exist_ok=True)
    write_changed(directory / "wuffs-v0.4.c", gzip.decompress(source))


def thumbnail_objects():
    sources = ["userspace/libraries/thumbnail.c", "vendor/tjpgd/tjpgd.c"]
    sources += [f"vendor/zlib/{s}.c" for s in ("adler32", "crc32", "inflate", "inftrees", "inffast", "zutil")]
    objects = []
    for source in sources:
        obj = BUILD / f"thumbnail_{Path(source).stem}.o"
        payload_tool(PIC_C_FLAGS + ["-DZ_SOLO", "-Ivendor/zlib", "-Ivendor/tjpgd",
                                    "-Iuserspace/libraries/image_port", source, "-o", obj])
        objects.append(obj)
    return objects


def image_decoder_object():
    prepare_image_decoder()
    obj = BUILD / "image_decode.o"
    payload_tool(PIC_C_FLAGS + ["-ffunction-sections", "-fdata-sections", "-I", BUILD / "wuffs",
                   "-I", "userspace/libraries/image_port", "userspace/libraries/image_decode.c", "-o", obj])
    return obj


UI_APPS = {*BOARD_GAMES, *CARD_GAMES, "welcome", "control_panel", "system_properties",
           "terminal", "keyboard_settings", "mouse_settings", "power_settings", "automatic_login_settings", "clipboard_prefs", "clipboard_viewer",
           "desktop_shell", "stickers", "sunday_drive", "sand_sparks", "editor", "paint", "find_window", "image_viewer", "pdf_viewer", "font_viewer",
           "json_editor", "hex_editor", "appearance", "date_time_settings", "file_manager", "resource_monitor", "open", "association_settings", "user_manager"}


# Protected service launches require static images. Init also starts open
# as a session-owned helper so the document survives the shell job.
DYNAMIC_UI_APPS = UI_APPS - {"desktop_shell", "welcome", "open"}
UI_SONAME = "libgultall_ui.so.1"


def build_ui(text_objects):
    common = DESKTOP_PIC + settings_extern() + [
        "--crate-name=gultall_ui",
        "--extern", f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}",
        "--extern", f"gultall_text={BUILD / 'libgultall_text.rlib'}",
        "userspace/libraries/ui.rs",
    ]
    payload_tool(common + ["--crate-type=rlib", "-o", BUILD / "libgultall_ui.rlib"])
    payload_tool(common + ["--crate-type=rlib", "--cfg", "ui_client", "-o", BUILD / "libgultall_ui_client.rlib"])
    archive = BUILD / "libgultall_ui_provider.a"
    payload_tool(common + ["--crate-type=staticlib", "--cfg", "ui_shared", "-o", archive])
    payload_tool(["ld.lld", "-shared", "--no-undefined", "--gc-sections", "--strip-debug",
                  "-z", "relro", "-z", "now", "--version-script=userspace/libraries/ui/exports.map",
                  "-soname", UI_SONAME, "-o", BUILD / f"{UI_SONAME}.elf",
                  "--whole-archive", archive, "--no-whole-archive", *text_objects])
    PAYLOAD_INVENTORY[UI_SONAME] = f"/lib/{UI_SONAME}"


def build_password_hash():
    archive = ROOT / "vendor/argon2/phc-winner-argon2-20190702.tar.gz"
    digest = "daf972a89577f8772602bf2eb38b6a3dd3d922bf5724d45e7f9589b5e830442c"
    if hashlib.sha256(archive.read_bytes()).hexdigest() != digest:
        raise ValueError("vendored Argon2 checksum mismatch")
    with tarfile.open(archive) as package:
        extract_changed(package, BUILD)
    source = BUILD / "phc-winner-argon2-20190702"
    port = ROOT / "userspace/libraries/argon2"
    flags = C_FLAGS + ["-ffunction-sections", "-fdata-sections", "-DARGON2_NO_THREADS",
                       "-I", port, "-I", source / "include"]
    sources = [source / "src" / name for name in ("argon2.c", "core.c", "ref.c", "blake2/blake2b.c")]
    objects = []
    for file in (*sources, port / "password.c"):
        object_file = BUILD / f"password_{file.stem}.o"
        payload_tool(flags + [file, "-o", object_file])
        objects.append(object_file)
    return objects


def settings_extern():
    return ["--extern", f"gultall_settings={BUILD / 'libgultall_settings.rlib'}",
            "-L", f"dependency={BUILD}"]


def build_settings():
    args = DESKTOP_PIC + ["--extern", f"gultall_syscall={BUILD / 'libgultall_syscall.rlib'}",
                           "userspace/libraries/settings.rs"]
    payload_tool(args + ["--crate-type=rlib", "--crate-name=gultall_settings",
                 "-o", BUILD / "libgultall_settings.rlib"])
    payload_tool(args + ["--crate-type=staticlib", "--cfg", "settings_c",
                 "-o", BUILD / "settings_c.a"])


def payload_tool(args, *, inputs=()):
    if _payload_build is None:
        # Standalone qualification probes can link against an existing stage.
        call(args)
    else:
        _payload_build.execute(args, inputs=inputs)
