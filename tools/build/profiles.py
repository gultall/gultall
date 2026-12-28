"""Image variants share the production system and use separate default disks."""
from enum import StrEnum

from build.common import BUILD, FIXTURE_IMAGE, SYSTEM_IMAGE


class Profile(StrEnum):
    SYSTEM = "system"
    TEST = "test"
    FIXTURE = "fixture"

    @property
    def disk(self):
        if self == Profile.SYSTEM:
            return SYSTEM_IMAGE
        if self == Profile.FIXTURE:
            return BUILD / FIXTURE_IMAGE
        return BUILD / f"gultall-{self}.img"

    @property
    def runtime_probes(self):
        return self != Profile.SYSTEM

    @property
    def application_probes(self):
        return self == Profile.TEST
