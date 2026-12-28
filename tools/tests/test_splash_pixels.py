from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from PIL import Image, ImageDraw

from generate_splash import BUILD_FIELD, MOCKUP, artwork, clear_text
from splash_pixels import Splash, label_font


def render_version(panorama, text):
    if panorama:
        image = artwork()
    else:
        with Image.open(MOCKUP) as source:
            image = source.convert("RGB")
        clear_text(image, BUILD_FIELD)
    draw = ImageDraw.Draw(image)
    font = label_font(24)
    cursor = 325
    for char in text:
        draw.text((cursor, 753), char, fill="#111111" if panorama else "#f5f5f5",
                  font=font, anchor="ls")
        cursor += round(font.getlength(char))
    return image


class SplashVersionTests(unittest.TestCase):
    def test_date_build_includes_revision_and_dirty_state(self):
        with TemporaryDirectory() as directory:
            ppm = Path(directory) / "capture.ppm"
            clean = "2026.12.28.1461d2d"
            for label, wrong in [(clean, clean + ".dirty"), (clean + ".dirty", clean)]:
                render_version(True, "Build " + label).save(ppm)
                splash = Splash(ppm)
                splash.version(label, "2026.12.28")
                splash.version_label(label)
                with self.assertRaises(AssertionError):
                    splash.version_label(wrong)
                with self.assertRaises(AssertionError):
                    splash.version(label, "2026.12.27")

    def test_distinguishes_single_character_changes_in_synthetic_frames(self):
        cases = (
            (False, "Milestone 35", ("Milestone 34", "Milestone 36", "Milestone 35c")),
            (True, "Milestone 36c", ("Milestone 36b", "Milestone 36")),
        )
        date = "2026.11.27"
        with TemporaryDirectory() as directory:
            ppm = Path(directory) / "capture.ppm"
            for panorama, label, wrong_labels in cases:
                text = f"Build M{label.split()[1]} ({date})"
                render_version(panorama, text).save(ppm)
                splash = Splash(ppm)
                with self.subTest(capture=panorama):
                    splash.version(label, date)
                    splash.version_label(label)
                    with self.assertRaises(AssertionError):
                        splash.version(label, "2026.11.28")
                for wrong_label in wrong_labels:
                    with self.subTest(capture=panorama, label=wrong_label):
                        with self.assertRaises(AssertionError):
                            splash.version(wrong_label, date)
                        with self.assertRaises(AssertionError):
                            splash.version_label(wrong_label)
