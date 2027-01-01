"""Host checks for the optional virtio-net launcher profiles."""
from pathlib import Path
import unittest

from emulator.qemu import command


class NetworkProfiles(unittest.TestCase):
    def test_fixture_defaults_and_no_nic(self):
        args = command(1, 128, "stdio")
        self.assertNotIn("-netdev", args)
        self.assertNotIn("-nic", args)
        self.assertNotIn("+rdrand", args[args.index("-cpu") + 1])
        args = command(1, 128, "stdio", network="none")
        self.assertEqual(args[args.index("-nic") + 1], "none")
        self.assertNotIn("-netdev", args)

    def test_user(self):
        for disk in (None, Path("system.img")):
            args = command(4, "4G", "stdio", system_image=disk, network="user")
            self.assertEqual(args[args.index("-cpu") + 1].count("+rdrand"), 1)
            self.assertEqual(args[args.index("-netdev") + 1], "user,id=n0")
            self.assertIn("virtio-net-pci,disable-legacy=on,netdev=n0", args)

    def test_datagram(self):
        args = command(1, 128, "stdio", network=("/tmp/G,0", Path("/tmp/H")))
        self.assertEqual(args[args.index("-netdev") + 1],
                         "dgram,id=n0,local.type=unix,local.path=/tmp/G,,0,"
                         "remote.type=unix,remote.path=/tmp/H")
        for invalid in (("G", "./G"), "raw", ("G",)):
            with self.assertRaises(ValueError):
                command(1, 128, "stdio", network=invalid)
