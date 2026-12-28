#!/usr/bin/env python3
"""Run host checks or a named Gultall test from any working directory."""
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
TOOLS = ROOT / "tools"
GROUPS = {
    "desktop": ("ui", "window-policy", "terminal-grid", "greeter-input"),
    "applications": ("unit-editor", "unit-file-manager", "unit-calculator", "unit-paint", "unit-json-editor", "pdf"),
    "storage": ("usb-bot", "unit-usb-uas", "usb-hub-ownership"),
    "userspace": ("unit-shell", "shell-rust", "command-metadata", "command-errors", "unit-environment"),
    "hardware": ("unit-smbios", "battery-panel", "cpu-samples"),
}


def suites():
    # A shell workflow can drive a single guest scenario multiple times.
    workflows = {p.stem: p for p in (TOOLS / "checks").glob("*.sh")}
    checks = {}
    for path in sorted((ROOT / "tests").glob("*/check_*.py")):
        if path.stem in {"check_launcher_helper", "check_usb_fixture"}:
            continue
        name = path.stem.removeprefix("check_").replace("_", "-")
        if name in checks:
            raise ValueError(f"Duplicate test name {name}")
        checks[name] = path
    return checks, workflows


def main(args):
    checks, workflows = suites()
    name, *options = args or ["host"]
    if name in ("--list", "-l", "-h", "--help"):
        print("just test [suite [options...]]\nDefault: host (Rust core and Python tests)")
        for group, names in GROUPS.items():
            print(f"{group}: {', '.join(names)}")
        print("workflows:", " ".join(sorted(workflows)))
        for area in sorted({p.parent.name for p in checks.values()}):
            print(f"{area} scenarios:", " ".join(n for n, p in checks.items() if p.parent.name == area))
        return 0

    env = os.environ.copy()
    env["PYTHONPATH"] = os.pathsep.join([str(ROOT), str(TOOLS), *filter(None, [env.get("PYTHONPATH")])])

    def run(command):
        subprocess.run(command, check=True, cwd=ROOT, env=env)

    if name in GROUPS or name == "host":
        if options:
            raise SystemExit(f"{name} takes no additional arguments")
        if name == "host":
            run(["cargo", "test", "-p", "gultall-core"])
            run([sys.executable, "-m", "unittest", "discover", "-s", "tools/tests"])
        else:
            for member in GROUPS[name]:
                run([sys.executable, "tools/test.py", member])
        return 0
    if name in workflows and (not options or name not in checks):
        run(["bash", str(workflows[name]), *options])
    elif name in checks:
        run([sys.executable, str(checks[name]), *options])
    else:
        raise SystemExit(f"Unknown suite {name!r}. Run 'just test --list' for available suites.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
