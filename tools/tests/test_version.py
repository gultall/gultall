"""Version handoff input validation; kernel consumes only the derived result."""
import json
import unittest
import gultall


class VersionTests(unittest.TestCase):
    def test_valid_identifiers_and_display_bounds(self):
        for label in ['Milestone 12c', 'Milestone 13', 'A' * 40, 'quote " and slash \\']:
            self.assertEqual(gultall.version_label(json.dumps(dict(version=1, label=label))), label)

    def test_unknown_on_missing_malformed_or_ambiguous_input(self):
        for data in [b'', b'\xff', 'null', '[]', '1', '{}',
                     '{"version":1,"label":"a","label":"b"}',
                     '{"version":1,"label":"a",}', '//comment\n{}']:
            self.assertIsNone(gultall.version_label(data))
        for fields in [dict(version=True, label='a'), dict(version=2, label='a'),
                       dict(version=1, label='a', extra=1), dict(version=1, label=1),
                       *[dict(version=1, label=s) for s in ['', 'a'*41, 'bad\nlabel', 'é', '\0']]]:
            self.assertIsNone(gultall.version_label(json.dumps(fields)))


class QualificationVersionTests(unittest.TestCase):
    def test_supplied_build_input_controls_guest_expectations(self):
        from pathlib import Path
        import runpy
        import tempfile
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "version.jsonc"
            for label, release in [("Milestone 44", "0.44.0"), ("Milestone 52c", "0.52.3")]:
                with self.subTest(label=label), patch.dict("os.environ", GULTALL_VERSION_CONFIG=str(config)):
                    config.write_text(json.dumps(dict(version=1, label=label)))
                    version = runpy.run_module("expected_version")
                    self.assertEqual(version["LABEL"], label)
                    self.assertEqual(version["RELEASE"], release)
                    self.assertEqual(version["RAW"], config.read_bytes())


class BuildIdentityTests(unittest.TestCase):
    def test_git_snapshot(self):
        from pathlib import Path
        import os
        import subprocess
        import tempfile
        from unittest.mock import patch
        from image import boot

        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ):
            os.environ.pop("GULTALL_VERSION_CONFIG", None)
            os.environ["SOURCE_DATE_EPOCH"] = "86400"
            self.assertEqual(boot.utc_build_date(), "1970.01.02")
            root = Path(directory)

            def git(*args):
                return subprocess.check_output(["git", *args], cwd=root, text=True).strip()

            with patch.object(boot, "ROOT", root):
                self.assertEqual(boot.version_input("2026.12.28"), b"")
                git("init", "-q")
                source = root / "file"
                source.write_text("initial")
                git("add", "file")
                git("-c", "user.name=Test", "-c", "user.email=test@example.org",
                    "commit", "-qm", "initial")
                label = "2026.12.28." + git("rev-parse", "HEAD")[:7]

                def check(suffix):
                    raw = boot.version_input("2026.12.28")
                    self.assertEqual(boot.version_label(raw), label + suffix)
                    self.assertEqual(boot.kernel_release(label + suffix), label + suffix)

                check("")
                source.write_text("modified")
                check(".dirty")
                git("add", "file")
                check(".dirty")
                git("restore", "--source=HEAD", "--staged", "--worktree", "file")
                check("")
                (root / "new").touch()
                check(".dirty")
