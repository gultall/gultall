"""Build the public toolkit with the same compiler and library as guest projects."""

from pathlib import Path
import shutil

from toolchain.native_toolchain import command

UI = Path(__file__).resolve().parents[2] / "userspace/studio/ui"
SOURCES = sorted(UI.glob("*.ts"))
INPUTS = (Path(__file__), *SOURCES)


def build(host, root, jobs):
    command(["make", "-C", host, f"-j{jobs}", "CONFIG_CLANG=y", "qjs"])
    toolkit = root / "usr/share/gultall"
    toolkit.mkdir(parents=True, exist_ok=True)
    for source in SOURCES:
        shutil.copyfile(source, toolkit / source.name)
    command([host / "qjs", root / "usr/share/typescript/bootstrap.mjs", "--declaration",
             *(source.name for source in SOURCES)], cwd=toolkit)
