# App Studio Code view

Use F12 to switch between Design and Code in the active form tab. Standalone
modules open directly in Code. Opening a different tab preserves the document
selection and scroll position. Editing sends changes to the same project
history and recovery buffer as design changes.

Choose an object at the top of Code to list its events. The event list shows
the bound method or marks the event unbound. Selecting a binding navigates to
the existing method. For the event already displayed, press **+** to open it.
For an unbound event **+** creates a typed method and binding. Inspecting
unbound events leaves source alone. Method insertion expects the starter's
default exported class extending the generated form class. If the class or
a bound method is unrecognizable, check the status message and use Members.

| Shortcut | Action |
| --- | --- |
| Ctrl+M | List functions, methods and handlers in the current buffer |
| Ctrl+F7 | Check the open project, including unsaved files |
| Ctrl+Space | Complete at the caret |
| Ctrl+Shift+Space | Show a call signature inside argument parentheses |
| Ctrl+G | Find the definition under the caret |
| Ctrl+F, Ctrl+H | Find or replace literal text within this file |
| F2 | Rename the selected control |
| Esc | Close the bottom strip |
| Tab, Enter | Insert four spaces or start a line with matching indentation |

Use the Code dropdown for the same commands. In a result list, use the
arrows and Enter or click **Go**. Select a completion before moving the caret.
For replacement, use **Next** to find the next match and **Replace** to
replace a selected match and advance.

Control rename updates TypeScript references, preserving control IDs.
For a binding named with the control's prefix, choose **Yes** to rename the
method and update all bindings to that method, or **No** to keep its name.
Conflicting members and ambiguous locations abort the edit.

## Implementation and verification

An installed QuickJS worker loads the compiler and regenerates typed form
bases from snapshots of the workspace. It never imports project source.
The UI ignores replies after edits or document switches. Compiler locations
are UTF-16 offsets. The editor translates them to scalar indices with
normalized line breaks. Diagnostics on virtual modules navigate to editable
form source. Source highlighting is lexical and handles unfinished comments
and strings. It treats template literals as a single string.

Requests run one at a time. A serialized snapshot can occupy at most 24 MiB
and a reply at most 1 MiB. Check and Complete list up to 256 results. Narrow
completion by typing a longer prefix. A subsequent request starts a fresh
worker after a transport failure.

Run the static worker and handler tests with the bootstrap QuickJS binary
and the SDK staging directory containing both the compiler and compiled IDE.

```sh
python3 tests/applications/check_studio_editor.py "$qjs" "$stage/usr/share"
```

For a desktop check, place a TextBox named body and two buttons. Generate a
click binding on just one. Enter `event.form.body.` inside that method,
complete `text`, and assign a number after a string containing an emoji on
the same line. Check the project and navigate to the type error, then change
the value to a string. Add a helper function, jump to it with Members, and
return to the click handler twice. Inspect the second button's events.
Verify that only one handler exists. Toggle F12 and visit main.ts before
returning to check unsaved text and caret retention. Try both choices in
the rename prompt with Undo between trials.

## Compiler diagnostics

Ctrl+F7 checks the current buffers in Code view. F5 saves all files before
building. Both commands use structured source spans and show up to 256
diagnostics in Output, with the first row selected. Use arrows and Enter
or click a row to jump to the highlighted span. F8 and Shift+F8 move to the
next and previous diagnostics. Ctrl+F8 reads the selected message in a dialog.
Hover over a marked line to read the message. Errors use a red gutter marker
and squiggle. Warnings use amber. Plain log entries do not open files.
Editing invalidates the results. Run Check again after making corrections.

The line-number gutter, source text, selection, pointer hit tests and popup
anchor share the same fixed-cell geometry. The system JetBrains Mono NL face
uses one cell per scalar, even for a missing glyph. Tabs advance to the next
multiple of four cells. The public Graphics helpers `cellWidth(size)` and
`cellText(x, baseline, text, color, size)` use the same integer advance.
Native clients use `PUI_CELL_WIDTH` and `PUI_CELL_TEXT` during canvas paint.
The size is 8–64 pixels. Expand tabs before drawing.

The IDE requests structured failures from the installed rad CLI with the
private `--studio-build` invocation. Normal command output is unchanged.
Both the compiler worker and the build pipe bound replies to 1 MiB.

Run the guest test with a stock image. It places a TypeScript fixture in
the user's home on a disposable image, creates a project with rad and checks
two files with a tab and a non-BMP character before each error. It repairs
both spans by typing in the IDE, verifies the saved bytes and launches the app.

```sh
PYTHONPATH=.:tools python3 tests/applications/check_studio_diagnostics.py build/gultall-system.img build/diagnostics --accel tcg
```
