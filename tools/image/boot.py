"""Version metadata and UEFI boot configuration."""
import json
import os
import re
import subprocess
import time
from build.common import BUILD, FIXTURE_PORT, ROOT
from build_cache import write_changed
from datetime import datetime, timezone
from pathlib import Path


def version_label(raw):
    """Validate version bytes; return unknown rather than inventing a label."""
    def unique(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError("duplicate version key")
            result[key] = value
        return result
    try:
        data = json.loads(raw, object_pairs_hook=unique)
        if (isinstance(data, dict) and set(data) == {"version", "label"}
                and type(data["version"]) is int and data["version"] == 1
                and isinstance(data["label"], str) and 1 <= len(data["label"]) <= 40
                and all(32 <= ord(c) <= 126 for c in data["label"])):
            return data["label"]
    except (ValueError, TypeError, UnicodeError):
        pass
    return None


def utc_build_date():
    epoch = int(os.environ.get("SOURCE_DATE_EPOCH", time.time()))
    return datetime.fromtimestamp(epoch, timezone.utc).strftime("%Y.%m.%d")


def version_input(build_date):
    override = os.environ.get("GULTALL_VERSION_CONFIG")
    if override is not None:
        path = Path(override)
        return path.read_bytes() if path.exists() else b""
    if not (ROOT / ".git").exists():
        # Source archives must never inherit a parent checkout's revision.
        return b""
    revision = subprocess.check_output(["git", "rev-parse", "--verify", "HEAD"], cwd=ROOT)
    changes = subprocess.check_output(
        ["git", "status", "--porcelain", "--untracked-files=normal"], cwd=ROOT)
    label = f"{build_date}.{revision[:7].decode('ascii')}"
    if changes:
        label += ".dirty"
    return (json.dumps(dict(version=1, label=label), indent=2) + "\n").encode()


def kernel_release(label):
    if re.fullmatch(r"[0-9]{4}\.[0-9]{2}\.[0-9]{2}\.[0-9a-f]{7}(?:\.dirty)?", label or ""):
        return label
    # Retain support for explicitly supplied historical images.
    milestone = re.fullmatch(r"Milestone ([0-9]+)([a-z]?)", label or "")
    if milestone is None:
        return None
    number, suffix = milestone.groups()
    patch = ord(suffix) - ord("a") + 1 if suffix else 0
    return f"0.{int(number)}.{patch}"


def prepare_about(label):
    """Rasterize bundled launcher artwork once, outside the window event loop."""
    from PIL import Image
    release = kernel_release(label)
    version = "Gultall" + (f" {release}" if release and release != label else "")
    lines = [f'const SYSTEM: &str = {json.dumps(version)};',
             f'const BUILD: &str = {json.dumps(label or "")};']
    for path in sorted((ROOT / "assets/icons").glob("*.png")):
        with Image.open(path) as image:
            rgba = image.convert("RGBA").resize((32, 32), Image.Resampling.LANCZOS)
            write_changed(BUILD / f"about-{path.stem}.rgba", rgba.tobytes())
    write_changed(BUILD / "about.rs", ("\n".join(lines) + "\n").encode())


def prepare_version():
    # Snapshot once: early handoff, /etc and native fixtures read the same build input.
    build_date = utc_build_date()
    raw = version_input(build_date)
    write_changed(BUILD / "version.jsonc", raw)
    label = version_label(raw)
    prepare_about(label)
    release = kernel_release(label)
    release_json = json.dumps(release)
    write_changed(BUILD / "version.rs", ("pub const LABEL: Option<&str> = " +
        ("Some(" + json.dumps(label) + ")" if label is not None else "None") + ";\n" +
        f'pub const DATED_LABEL: bool = {str(bool(label and label == release)).lower()};\n' +
        f'pub const BUILD_DATE: &str = "{build_date}";\n' +
        f'pub const KERNEL_RELEASE_JSON: &str = {json.dumps(release_json)};\n').encode())


def host_share_tag():
    tag = os.environ.get("GULTALL_HOST_SHARE_TAG", "gultall-host")
    if tag and re.fullmatch(r"[A-Za-z0-9_.-]{1,36}", tag) is None:
        raise ValueError("GULTALL_HOST_SHARE_TAG must be empty or 1–36 letters, digits, dots, dashes or underscores")
    return tag


def set_limine_timeout(config, seconds):
    updated, count = re.subn(r"^timeout:[ \t]*[0-9]+[ \t]*$", f"timeout: {seconds}", config, flags=re.M)
    if count != 1:
        raise ValueError("expected one numeric Limine timeout")
    return updated


def boot_config(diagnostics=False, firmware_desktop=False, trackpad_diagnostics=False, volumes=None, *, fixture=False):
    # USB boots keep the loader visible so pre-kernel failures can be reported.
    menu = "timeout: 1\nverbose: yes\ninterface_branding: Gultall hardware boot\n" if diagnostics else "timeout: 0\n"

    # The boot protocol retains its existing on-disk option names.
    selectors = {"m23": "GULTALL_EXT4_DISK", "m24": "GULTALL_JOURNAL_DISK"}
    disks = [(profile, os.environ[key]) for profile, key in selectors.items() if key in os.environ]
    if volumes and not fixture:
        disks.append(("system", "auto"))
        menu = "timeout: 1\n"
    if len(disks) > 1:
        raise ValueError("select one disk profile")
    for profile, disk in disks:
        if profile == "system" and disk == "auto":
            continue
        if re.fullmatch(r"[0-9a-fA-F]{2}:[01][0-9a-fA-F]\.[0-7]", disk) is None:
            raise ValueError(f"{selectors[profile]} must be a PCI bus:slot.function such as 00:05.0")

    case = os.environ.get("GULTALL_EXT4_CASE", "0") if os.environ.get("GULTALL_EXT4_TESTS") == "1" else "0"
    if re.fullmatch(r"[0-9]+", case) is None:
        raise ValueError("GULTALL_EXT4_CASE must be a nonnegative integer")

    host_share = host_share_tag() if volumes else None

    def entry(title, option=None):
        config = f"\n/{title}\n    protocol: limine\n    path: boot():/gultall\n    paging_mode: 4level\n    resolution: 1920x1080x32\n"
        disk_option = f"{disks[0][0]}-disk={disks[0][1]}" if disks else None
        volume_options = []
        if volumes:
            disk, root, data, data_disk = volumes
            volume_options = [f"system-gpt-id={disk}", f"system-partuuid={root}"]
            if fixture:
                volume_options.append(f"fixture-root=00:{FIXTURE_PORT}")
            else:
                volume_options += [f"data-disk={data_disk}", f"data-partuuid={data}"]
        options = [word for word in (option, disk_option, *volume_options,
                                     f"host-share={host_share}" if host_share else None,
                                     f"m23-test={case}" if case != "0" else None) if word]
        return config + (f"    cmdline: {' '.join(options)}\n" if options else "")

    desktop = entry("Gultall", "firmware-desktop")
    trackpad = entry("Gultall trackpad diagnostics", "trackpad-diagnostics")
    if trackpad_diagnostics:
        return menu + trackpad + desktop
    if firmware_desktop:
        return menu + desktop + (trackpad if diagnostics else "")
    return menu + entry("Gultall")
