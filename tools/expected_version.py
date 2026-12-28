"""Guest checks use the host's version input, never the guest's own report.

For an image built elsewhere set GULTALL_VERSION_CONFIG to its original
version.jsonc. Snapshot the input before starting any guest scenarios.
"""
from image.boot import kernel_release, utc_build_date, version_input, version_label


RAW = version_input(utc_build_date())
LABEL = version_label(RAW) or "Version unknown"
RELEASE = kernel_release(LABEL)
