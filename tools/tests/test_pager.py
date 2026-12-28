"""A failed M15d qualification attempt must invalidate earlier success evidence."""
from PIL import Image
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from tests.shell import check_pager as q


class EvidenceTests(unittest.TestCase):
    def test_failed_build_or_boot_removes_success(self):
        with tempfile.TemporaryDirectory() as temp, patch.object(q.gultall,'BUILD',Path(temp)):
            for build in [True,False]:
                directory=Path(temp)/'m15d/1-virtio'
                directory.mkdir(parents=True,exist_ok=True)
                for artifact in ['result.json','commands.json','final.ppm']:
                    (directory/artifact).write_text('stale')
                with patch.object(q.gultall,'build',side_effect=RuntimeError('build')), \
                     patch.object(q,'Guest',side_effect=RuntimeError('boot')), patch.dict(q.os.environ):
                    with self.assertRaises(RuntimeError):q.run(build=build)
                for artifact in ['result.json','commands.json','final.ppm']:
                    self.assertFalse((directory/artifact).exists())

    def test_rejects_residual_pager_status_anywhere_after_prompt_returns(self):
        def draw(row, text, **style):
            for column, char in enumerate(text):
                pixels = q.glyph(ord(char), **style)
                frame.paste(Image.frombytes("RGB", (12, 16), pixels), (column * 12, row * 16))

        with tempfile.TemporaryDirectory() as temp:
            capture = Path(temp) / 'restored.ppm'
            frame = Image.new("RGB", (240, 16 * 5))
            prompt = "gultall:/ $ "
            draw(2, prompt)
            x = len(prompt) * 12
            frame.paste("white", (x, 47, x + 12, 48))
            frame.save(capture)
            q.restored_pixels(capture)
            for row in (0, 1, 3, 4):
                with self.subTest(row=row):
                    draw(row, "man rows 1-9", bold=True, foreground=7, background=4)
                    frame.save(capture)
                    with self.assertRaisesRegex(AssertionError, f"Pager status remains visible on rows \\[{row}\\]"):
                        q.restored_pixels(capture)
                    draw(row, " " * 12)
