"""Check the registry and launchers packaged on the desktop image."""
import unittest

from command_metadata import ROOT, load_json


def read(path):
    return load_json(path.read_bytes(), path, comments=True)


class FileAssociations(unittest.TestCase):
    def test_shipped_handlers(self):
        config = ROOT / 'config'
        registry = read(config / 'file-associations.jsonc')
        launchers = {f'/usr/launcher/{path.name}': read(path)
                     for path in (config / 'launcher').glob('*.jsonc')}
        extensions = registry['extensions']
        defaults = registry['defaults']
        for ext, mime in extensions.items():
            with self.subTest(extension=ext):
                self.assertIn(mime, registry['types'])
                handler = launchers[defaults[mime]]
                self.assertIn(ext, handler['file_types'])
                self.assertIn(mime, handler['mime_types'])
        for path, app in launchers.items():
            with self.subTest(launcher=path):
                for ext in app.get('file_types', []):
                    self.assertIn(extensions[ext], app['mime_types'])

        editor = ('c h cpp cc cxx hpp hh hxx rs s asm sh html htm css '
                  'ts cjs jsx tsx ini conf cfg toml yaml yml log csv tsv xml')
        for ext in editor.split():
            self.assertEqual(defaults[extensions[ext]], '/usr/launcher/editor.jsonc', ext)
        self.assertEqual(defaults[extensions['studio']], '/usr/launcher/app-studio.jsonc')
        self.assertEqual(defaults[extensions['json']], '/usr/launcher/json-editor.jsonc')
        self.assertEqual(defaults[extensions['bin']], '/usr/launcher/hex-editor.jsonc')
        self.assertEqual(defaults[extensions['png']], '/usr/launcher/image-viewer.jsonc')
        self.assertIn('png', launchers['/usr/launcher/paint.jsonc']['file_types'])
