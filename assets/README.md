# Desktop artwork

## Add a wallpaper

Place a PNG or JPEG directly in [wallpapers/](wallpapers), record its
origin and license in the [wallpaper notes](wallpapers/README.md), and run
`just build-system`. The image builder copies regular files ending in
`.png`, `.jpg` or `.jpeg` to `/usr/share/wallpapers/` under their original
names. Extensions are case insensitive. Hidden files, symlinks and nested
directories are skipped.

Select the installed file in Appearance to use it as the desktop background.
The default desktop settings live in [desktop.jsonc](../config/desktop.jsonc).

## Icons

- [icons/](icons) holds application, launcher and desktop PNGs. Applications
  embed their artwork. The builder uses `APPLICATION_ICONS` in
  [gultall.py](../tools/gultall.py) for executable icons and prepares
  32×32 RGBA images for About boxes.
- [icons/files/](icons/files) supplies the document icons installed under
  `/usr/icons/`. See [file icons](../docs/development/ui-metadata.md#file-icons) for
  the MIME mapping and naming rules.
- [icons/large/](icons/large) contains 48×48 artwork for Control Panel
  and System. [icons/tray/](icons/tray) contains the battery sprite strip.

## Boot and sign-in

The core build uses [panorama.png](branding/panorama.png) for the splash.
Run `python3 tools/prepare_greeter_art.py` after changing
[greeter.png](desktop/greeter.png) and `python3 tools/prepare_sas_art.py`
after changing [security.svg](desktop/security.svg). The latter requires
`rsvg-convert`. Include the regenerated files under `userspace/` with the
source changes.

The [desktop test fixtures](../tools/fixtures/desktop) include a legacy
splash and a dark theme reference used for visual checks.
