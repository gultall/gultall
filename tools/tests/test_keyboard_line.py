"""The qualification validator must reject incomplete or contradictory runs."""
import unittest
from tests.kernel import check_keyboard_line as q


class ValidatorTests(unittest.TestCase):
    def test_required_markers(self):
        text='\n'.join(q.REQUIRED + q.RECOVERY_MARKERS)
        q.validate_focused(text, 33)
        for marker in q.REQUIRED:
            with self.subTest(marker=marker), self.assertRaises(ValueError):
                q.validate_focused(text.replace(marker, ''), 33)
        for marker in q.RECOVERY_MARKERS:
            with self.subTest(missing_recovery=marker), self.assertRaises(ValueError):
                q.validate_focused(text.replace(marker, '', 1), 33)
            with self.subTest(extra_recovery=marker), self.assertRaises(ValueError):
                q.validate_focused(text+'\n'+marker, 33)
        for extra in ['FATAL', 'USER_FAULT', q.REQUIRED[0]]:
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                q.validate_focused(text+'\n'+extra, 33)
        with self.assertRaises(ValueError):
            q.validate_focused(text, 0)


class PromptTests(unittest.TestCase):
    def test_prompt_colors_preserve_user_and_raw_stream(self):
        from unittest.mock import Mock

        guest = q.Guest.__new__(q.Guest)
        guest.log = Mock()
        for host in ("gultall", "?@gultall", "alice@gultall"):
            with self.subTest(host=host):
                raw = f"\x1b[0;92m{host}\x1b[0m:/ $ \x1b[0;92munchanged\x1b[0m"
                guest.log.read_text.return_value = raw
                self.assertEqual(guest.text(raw=True), raw)
                self.assertEqual(guest.text(), f"{host}:/ $ \x1b[0;92munchanged\x1b[0m")
