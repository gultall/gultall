"""Build variants must not overwrite each other's default disks."""
from contextlib import redirect_stderr
from io import StringIO
import os
import unittest
from unittest.mock import patch

from build.profiles import Profile
import gultall


class ProfileTests(unittest.TestCase):
    def test_standalone_payload_build_selects_matching_profile(self):
        with (patch("build.userspace.build_lock"), patch("build.userspace.prepare_version"),
              patch("build.userspace.build_payloads") as build):
            for system, profile in [(False, Profile.FIXTURE), (True, Profile.SYSTEM)]:
                gultall.payloads(system=system)
                self.assertEqual(build.call_args.kwargs["profile"], profile)

    def test_build_and_run_use_distinct_matching_disks(self):
        self.assertEqual(len({profile.disk for profile in Profile}), len(Profile))
        for profile in Profile:
            with self.subTest(profile=profile), patch("gultall.build") as build:
                with patch("sys.argv", ["gultall", "build", "--profile", profile.value]):
                    gultall.main()
                opts = build.call_args.kwargs
                self.assertEqual(opts["profile"], profile)
                self.assertEqual(opts["system"], profile != Profile.FIXTURE)
                self.assertEqual(opts["system_output"], None if profile == Profile.FIXTURE else profile.disk)
                with (patch("sys.argv", ["gultall", "run", "--profile", profile.value]),
                      patch("gultall.Path.is_file", return_value=True), patch("gultall.call") as execute,
                      patch("gultall.interactive_display", return_value="none")):
                    gultall.main()
                self.assertIn(str(profile.disk), " ".join(map(str, execute.call_args.args[0])))

    def test_profile_probe_policy(self):
        self.assertFalse(Profile.SYSTEM.runtime_probes)
        self.assertFalse(Profile.SYSTEM.application_probes)
        self.assertTrue(Profile.FIXTURE.runtime_probes)
        self.assertFalse(Profile.FIXTURE.application_probes)
        self.assertTrue(Profile.TEST.runtime_probes)
        self.assertTrue(Profile.TEST.application_probes)

    def test_conflicting_profiles_rejected_before_build(self):
        with (patch("sys.argv", ["gultall", "build", "--fixture", "--profile", "system"]),
              redirect_stderr(StringIO()), self.assertRaises(SystemExit) as error):
            gultall.main()
        self.assertEqual(error.exception.code, 2)

    @patch.dict(os.environ, {"GULTALL_JOURNAL_DISK": "00:07.0"}, clear=True)
    def test_journal_device_uses_existing_loader_protocol(self):
        self.assertIn("m24-disk=00:07.0", gultall.boot_config(fixture=True))
