"""Build the pinned QuickJS engine, native SDK and Gultall shell."""

from pathlib import Path
import shutil
import json

from toolchain.native_toolchain import command


SHELL = Path(__file__).resolve().parents[2] / "userspace/commands/hosted/qjs.c"
DEBUG = SHELL.with_name("qjs_debug.c")
APP = SHELL.parents[2] / "libraries/qjs_app.c"
DECODER = APP.with_name("image_decode.c")
WINDOW = APP.with_name("qjs_window.c")
CANVAS = APP.with_name("qjs_canvas.c")
RAD = SHELL.with_name("rad.c")
STUDIO = SHELL.with_name("app-studio.c")
RUNNER = SHELL.with_name("rad-runner.c")
VALIDATOR = SHELL.parents[2] / "studio/package.js"
INPUTS = (Path(__file__), SHELL, DEBUG, DEBUG.with_suffix(".h"), APP, APP.with_suffix(".h"), APP.with_name("ui.h"),
          DECODER, DECODER.with_suffix(".h"), *APP.parents[2].glob("vendor/wuffs/*.c.gz"),
          WINDOW, WINDOW.with_suffix(".h"), CANVAS, CANVAS.with_suffix(".h"),
          RAD, STUDIO, RAD.with_name("rad_project.h"), STUDIO.with_name("studio_run.h"),
          *(RAD.with_name(h + ".h") for h in ("launch", "input", "diagnostic", "native_file")),
          STUDIO.with_name("studio_analysis.h"), STUDIO.with_name("studio_preview.h"),
          RUNNER, VALIDATOR, APP.parent / "gultall_format.h", APP.parent / "gultall.h")


def build(source, work, cc, root, console, lines, install_binary):
    version = (source / "VERSION").read_text().strip()
    flags = [cc, "-O2", "-std=gnu11", "-fwrapv", "-I", source, f'-DCONFIG_VERSION="{version}"']
    objects = []
    for unit in ("quickjs", "dtoa", "libregexp", "libunicode", "cutils"):
        obj = work / f"qjs-{unit}.o"
        command([*flags, "-c", source / f"{unit}.c", "-o", obj])
        objects.append(obj)

    # The public SDK links only the engine. The shell handles the native
    # console, module search, files and stream ownership.
    library = root / "usr/lib/libquickjs.a"
    command(["llvm-ar", "rcs", library, *objects])
    shutil.copyfile(source / "quickjs.h", root / "usr/include/quickjs.h")
    host = work / "qjs_app.o"
    command([*flags, "-c", APP, "-o", host])
    command(["llvm-ar", "rcs", root / "usr/lib/libqjs_app.a", host])
    shutil.copyfile(APP.with_suffix(".h"), root / "usr/include/qjs_app.h")
    window, canvas = work / "qjs_window.o", work / "qjs_canvas.o"
    for unit, obj in ((WINDOW, window), (CANVAS, canvas)):
        command([*flags, "-DGULTALL_CONSOLE_APP", "-c", unit, "-o", obj])
    decoder = work / "image_decode.o"
    command([*flags, "-DGULTALL_IMAGE_HOST", "-I", work.parent.parent / "wuffs",
             "-include", "stdlib.h", "-c", DECODER, "-o", decoder])
    command(["llvm-ar", "rcs", root / "usr/lib/libqjs_window.a", window, canvas, decoder])
    shutil.copyfile(WINDOW.with_suffix(".h"), root / "usr/include/qjs_window.h")
    ui = work.parent.parent / "libgultall_ui.so.1.elf"
    native = [window, canvas, decoder, host, library, ui]
    target = work / "qjs"
    # Keep the upstream shell's 1 MiB recursion budget and reserve equal
    # space for native callbacks and startup on a demand-paged stack.
    command([*flags, "-Wl,-z,stack-size=2097152", source / "quickjs-libc.c",
             "-I", APP.parent, SHELL, DEBUG, console, lines, *native, "-o", target])
    install_binary(target, root, "qjs")
    target = work / "rad"
    command([*flags, "-Wl,-z,stack-size=2097152", source / "quickjs-libc.c",
             RAD, library, "-o", target])
    install_binary(target, root, "rad")
    target = work / "app-studio"
    command([*flags, "-Wl,-z,stack-size=2097152", source / "quickjs-libc.c",
             "-I", APP.parent, STUDIO, *native, "-o", target])
    install_binary(target, root, "app-studio")
    build_runner(source, work, flags, root, install_binary, native)


def build_runner(source, work, flags, root, install_binary, native):
    # Embed the validator in the system launcher. It never comes from the app.
    (work / "package.inc").write_text(json.dumps(VALIDATOR.read_text()))
    target = work / "rad-runner"
    command([*flags, "-Wl,-z,stack-size=2097152", source / "quickjs-libc.c",
             "-I", APP.parent, "-I", work, RUNNER, DEBUG, *native, "-o", target])
    install_binary(target, root, "rad-runner")
