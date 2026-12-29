# App Studio controls gallery

Copy [gallery.mjs](../../tests/applications/fixtures/gallery.mjs) to a Gultall
desktop account. Run `qjs --app gallery.mjs` in a terminal. The file uses
the same public `gultall/ui` classes as a graphical TypeScript project.
The [visual designer](studio-designer.md) uses the same component registry.

* Select a ListView row to display its icon. ListView and DataGrid use
  tab-separated strings with equal-width columns. Click a grid cell and type
  to append, press Backspace to remove a character or Delete to clear it.
  Move with the arrow keys. Use Left and Right to collapse and expand tree
  branches or click their signs.
* Drag the slider or scroll bar. Change the spin box with its buttons, arrow
  keys or wheel. Pick a date or time field with Left and Right and adjust it
  with Up and Down. Values use local civil formats YYYY-MM-DD and HH:MM:SS.
* Open the color or font list with Space. Try the wheel, End, Escape and
  clicking a row. The font list previews the system face at different
  pixel sizes. The color list changes the ellipse fill.
* Choose **Open**, **Save** or **Folder**. Use Go to visit the selected
  directory or a typed absolute path. Use Up for its parent. Each dialog
  returns a path or null on cancellation. Save confirms replacement but
  leaves the write to the application. The directory limit is 16,384 entries.
* **Copy text** replaces the desktop clipboard with a sample containing the
  date, then reads it back. Clipboard text is UTF-8 and requires an open
  desktop form. Reads are limited to 4 MiB and return an empty string if no
  text is available. Transfer errors throw.

## Using the API

Visual controls belong in a form's `children`. Timer, ImageList, Clipboard
and the dialogs belong in `components`. A designer Timer uses
`new Timer(form)` before the form opens. The form starts enabled timers
when it opens and disposes them when it closes. The default is enabled.
Set `timer.enabled` to pause or resume. For manual ownership create
`new Timer()` and call `timer.start(form)` after showing the form.
Calling `start(form)` again resets the countdown. Ticks wait for async
handlers to settle before rescheduling. Use `stop()` to pause or
`dispose()` for permanent shutdown.

Each image is a snapshot
of a tightly packed RGBA ArrayBuffer with four bytes per pixel. Width and
height must be whole numbers from 1 through 4096.

To customize only a list's appearance, assign a synchronous row painter.
The toolkit clips it to the row and supplies local coordinates. The same
painter draws the closed selection with `collapsed` set to true.

```ts
import {ComboBox} from "gultall/ui";
const units = new ComboBox(1, 8, 8, 120, 28);
units.items = ["Small", "Medium", "Large"];
units.selectedIndex = 1;
units.onDrawRow = ({graphics, text, index, selected}) => {
    graphics.text(4, 16, text, selected ? 0xffffff : 0x70baff, 12 + index * 2);
};
```

## Regression checks

Run the SDK's bootstrap QuickJS on
`tests/applications/fixtures/gallery-check.mjs`, passing the absolute
staged `usr/share` directory as its argument. This checks typed form
generation and simulated input. Run the desktop checks from the repository
root with the normal test environment. The test stages the gallery in a
copy of the supplied image and uses that guest's clipboard.

```sh
python3 -m tests.applications.check_studio_forms IMAGE OUTPUT --gallery --accel tcg
```
