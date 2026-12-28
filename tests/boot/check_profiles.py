"""Check installed bytes in clean builds of the three image profiles."""
import argparse
from pathlib import Path
import subprocess
import tempfile

from build.common import BUILD
from build.profiles import Profile
import disk_layout

RUNTIME = {"/tests/" + name for name in (
    "rust_std", "mlibc_copy", "mlibc_probe", "mlibc_posix_probe", "tls_probe")}
APPLICATION = {"/bin/format_probe", "/tests/power_request_probe", "/tests/acl_probe"}
SHIPPED = {"/bin/clang", "/bin/terminal", "/usr/share/licenses/mlibc/LICENSE",
           "/usr/share/licenses/rust/COPYRIGHT-library.html"}


def check(profile, image):
    with image.open("rb") as stream:
        layout = disk_layout.read_layout(stream)
    if profile == Profile.FIXTURE:
        _, root = layout.parts
        if root.name != "Gultall fixture":
            raise ValueError(f"{image} is not a fixture")
        required, excluded = {"/bin/init"}, set()
    else:
        _, root = disk_layout.system_partitions(layout)
        required = SHIPPED.copy()
        if profile.runtime_probes:
            required.update(RUNTIME)
        if profile.application_probes:
            required.update(APPLICATION)
        excluded = (RUNTIME | APPLICATION) - required
    with tempfile.TemporaryDirectory(dir=BUILD) as tmp:
        volume = disk_layout.extract_partition(image, root, Path(tmp) / "root.img")
        for name in sorted(required | excluded):
            result = subprocess.run(["debugfs", "-R", f"stat {name}", volume],
                                    check=True, capture_output=True)
            if name in required and b"Type: regular" not in result.stdout:
                raise ValueError(f"{image} missing {name}: {result.stderr!r}")
            if name in excluded and b"File not found" not in result.stderr:
                raise ValueError(f"{image} expected {name} to be absent: {result.stderr!r}")
    print(f"{profile}: {image} passed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for profile in Profile:
        parser.add_argument(f"--{profile}", type=Path, default=profile.disk)
    args = parser.parse_args()
    BUILD.mkdir(exist_ok=True)
    for profile in Profile:
        check(profile, getattr(args, profile.value))


if __name__ == "__main__":
    main()
