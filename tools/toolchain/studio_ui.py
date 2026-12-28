"""Build the public toolkit with the same compiler and library as guest projects."""

from pathlib import Path
import shutil

from toolchain.native_toolchain import command

UI = Path(__file__).resolve().parents[2] / "userspace/studio/ui"
SOURCES = sorted(UI.glob("*.ts"))
PROJECT = [UI.parent / name for name in ("project.ts", "json.ts", "edit.ts")]
RAD = sorted((UI.parent / "rad").glob("*.mjs"))
# All IDE imports use relative .js names. Compile against the same sources
# shipped to the guest, without requiring an existing App Studio installation.
IDE = sorted((UI.parent / "ide").glob("*.ts"))
INPUTS = (Path(__file__), *SOURCES, *PROJECT, *RAD, *IDE)


def build(host, root, jobs):
    command(["make", "-C", host, f"-j{jobs}", "CONFIG_CLANG=y", "qjs"])
    toolkit = root / "usr/share/gultall"
    toolkit.mkdir(parents=True, exist_ok=True)
    workspace = SOURCES + PROJECT + IDE
    for source in workspace:
        shutil.copyfile(source, toolkit / source.name)
    command([host / "qjs", root / "usr/share/typescript/bootstrap.mjs", "--declaration",
             *(source.name for source in workspace)], cwd=toolkit)

    rad = root / "usr/share/rad"
    rad.mkdir()
    for source in PROJECT + RAD:
        shutil.copyfile(source, rad / source.name)
    command([host / "qjs", root / "usr/share/typescript/bootstrap.mjs", "--declaration",
             *(source.name for source in PROJECT)], cwd=rad)
